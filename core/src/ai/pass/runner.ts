import type { z } from "zod";
import type { ApiErrorBody } from "../../api/errors.ts";
import type { scanEventData } from "../../api/events.ts";
import { isUnchanged } from "../explanations.ts";
import { inputHashOf } from "../prepare.ts";
import type { AiSettings } from "../providers.ts";
import type { AiService } from "../service.ts";
import type { PassClock } from "./clock.ts";
import {
  currentUnitOf,
  EXPLAIN_MORE_UNITS,
  freshPass,
  isActive,
  MAX_QUEUE,
  type PassState,
  passStatus,
} from "./state.ts";
import { type Entry, type PassRef, type PassStore, step } from "./step.ts";

export type AiProgress = z.infer<(typeof scanEventData)["ai.progress"]>;

export type PassDeps = {
  readonly service: AiService;
  readonly settings: () => Promise<AiSettings>;
  readonly store: PassStore;
  readonly clock: PassClock;
  // For the scan's `ai.progress` events (DESIGN.md §16.10)
  readonly onProgress?: (ref: PassRef, progress: AiProgress) => void;
};

export type PassRunner = {
  // After a finished scan (DESIGN.md §8 step 11, §10.7)
  start(ref: PassRef): Promise<PassState>;
  resume(ref: PassRef): Promise<PassState>;
  // At start-up: a pass that was running, queued, paused or waiting for consent carries on
  restore(ref: PassRef): Promise<PassState | null>;
  stop(ref: PassRef): Promise<PassState | null>;
  explainMore(ref: PassRef): Promise<PassState | null>;
  // After POST /api/ai/consent is saved: passes in awaiting_consent go on
  consentGranted(): Promise<void>;
  status(ref: PassRef): PassState | null;
  // The loop is idle, or waiting on the clock
  settled(): Promise<void>;
  // Shutdown: in-flight work is abandoned, and saved states stay as they were for restore()
  close(): Promise<void>;
};

const INTERNAL: ApiErrorBody = {
  code: "internal_error",
  message: "patchit couldn't save the AI pass. Check the data folder, then resume it.",
};

export function createPassRunner(deps: PassDeps): PassRunner {
  // One call at a time, across every scan, in the order passes started (DESIGN.md §10.7)
  const entries = new Map<string, Entry>();
  let loop: Promise<void> | null = null;
  let dirty = false;
  let sleeping = false;
  let closed = false;
  let wake = new AbortController();
  const waiters: (() => void)[] = [];

  const notify = (): void => {
    for (const resolve of waiters.splice(0)) resolve();
  };

  const save = async (e: Entry): Promise<void> => {
    await deps.store.savePass(e.ref, e.state);
    deps.onProgress?.(e.ref, { ...passStatus(e.state), currentUnitId: currentUnitOf(e.state) });
  };

  const entryOf = (ref: PassRef, state: PassState): Entry => {
    const entry: Entry = { ref, state, units: null, abort: new AbortController(), save };
    entries.set(ref.scanId, entry);
    return entry;
  };

  const sleep = async (ms: number, signal: AbortSignal): Promise<boolean> => {
    sleeping = true;
    notify();
    try {
      return await deps.clock.wait(ms, signal);
    } finally {
      sleeping = false;
    }
  };

  const pausedUntil = (e: Entry): number => Date.parse(e.state.pausedUntil ?? "") || 0;

  // DESIGN.md §10.7: a rate limit pauses every pass, since they share the provider
  const tick = async (): Promise<boolean> => {
    const active = [...entries.values()].filter((e) => isActive(e.state));
    const head = active[0];
    if (head === undefined) return false;
    const paused = active.filter((e) => e.state.state === "paused_rate_limit");
    const until = Math.max(0, ...paused.map(pausedUntil));
    const waitMs = until - deps.clock.now().getTime();
    if (waitMs > 0) {
      wake = new AbortController();
      await sleep(waitMs, wake.signal);
      return true;
    }
    for (const e of paused) {
      e.state = { ...e.state, state: "queued", pausedUntil: null };
      await save(e);
    }
    try {
      await step(head, { ...deps, sleep });
    } catch {
      head.state = { ...head.state, state: "failed", error: INTERNAL };
      await save(head).catch(() => undefined);
    }
    if (!isActive(head.state) && head.state.state !== "awaiting_consent") {
      entries.delete(head.ref.scanId);
    }
    return true;
  };

  const run = async (): Promise<void> => {
    for (;;) {
      dirty = false;
      const worked = closed ? false : await tick();
      if (!worked && !dirty) {
        loop = null;
        notify();
        return;
      }
    }
  };

  const kick = (): void => {
    dirty = true;
    wake.abort();
    if (loop === null && !closed) loop = run();
  };

  const loadState = async (ref: PassRef): Promise<PassState | null> =>
    entries.get(ref.scanId)?.state ?? (await deps.store.loadPass(ref));

  const halt = async (e: Entry, state: PassState["state"]): Promise<void> => {
    e.abort.abort();
    e.state = { ...e.state, state, pausedUntil: null, updatedAt: deps.clock.now().toISOString() };
    await save(e);
    entries.delete(e.ref.scanId);
  };

  // DESIGN.md §10.7: units whose explanation has the same inputHash are left out
  const start = async (ref: PassRef): Promise<PassState> => {
    const running = entries.get(ref.scanId);
    if (running !== undefined) return running.state;
    const now = deps.clock.now();
    const ai = await deps.settings();
    const settle = async (state: PassState): Promise<PassState> => {
      await deps.store.savePass(ref, state);
      deps.onProgress?.(ref, { ...passStatus(state), currentUnitId: null });
      return state;
    };
    if (!ai.autoExplain) return settle(freshPass("off", now));
    if (ai.provider === null) return settle(freshPass("no_provider", now));
    const resolved = await deps.service.resolved();
    if (!resolved.ok) {
      return settle(freshPass("failed", now, { code: resolved.code, message: resolved.message }));
    }
    const units = (await deps.store.units(ref)) ?? [];
    const queue: string[] = [];
    for (const unit of units.slice(0, MAX_QUEUE)) {
      const previous = await deps.store.readExplanation(ref.repoId, unit.unitId);
      if (!isUnchanged(previous, inputHashOf(unit.input, resolved.value))) queue.push(unit.unitId);
    }
    // A newer scan's pass replaces an older one for the same repository
    for (const other of [...entries.values()]) {
      const parked = isActive(other.state) || other.state.state === "awaiting_consent";
      if (parked && other.ref.repoId === ref.repoId && other.ref.scanId !== ref.scanId) {
        await halt(other, "stopped");
      }
    }
    const state: PassState = {
      ...freshPass(queue.length === 0 ? "done" : "queued", now),
      provider: resolved.value.provider,
      model: resolved.value.model,
      queue,
      limit: ai.maxUnitsPerScan,
    };
    const entry = entryOf(ref, state);
    entry.units = new Map(units.map((u) => [u.unitId, u]));
    await save(entry);
    if (state.state === "done") entries.delete(ref.scanId);
    kick();
    return state;
  };

  const requeue = async (ref: PassRef, state: PassState, patch: Partial<PassState> = {}) => {
    const entry = entries.get(ref.scanId) ?? entryOf(ref, state);
    entry.state = { ...state, ...patch, updatedAt: deps.clock.now().toISOString() };
    await save(entry);
    kick();
    return entry.state;
  };

  return {
    start,

    async resume(ref) {
      const state = await loadState(ref);
      if (state === null || state.state === "off" || state.state === "no_provider")
        return start(ref);
      if (state.state === "done" || (isActive(state) && entries.has(ref.scanId))) return state;
      const entry = entries.get(ref.scanId);
      if (entry !== undefined) entry.abort = new AbortController();
      return requeue(ref, state, {
        state: "queued",
        pausedUntil: null,
        error: null,
        retries: 0,
        firstUnitId: null,
      });
    },

    async restore(ref) {
      const state = await deps.store.loadPass(ref);
      if (state === null) return null;
      if (!isActive(state) && state.state !== "awaiting_consent") return state;
      const entry = entries.get(ref.scanId) ?? entryOf(ref, state);
      kick();
      return entry.state;
    },

    async stop(ref) {
      const entry = entries.get(ref.scanId);
      if (entry !== undefined) {
        await halt(entry, "stopped");
        kick();
        return entry.state;
      }
      const state = await deps.store.loadPass(ref);
      if (state === null || (!isActive(state) && state.state !== "awaiting_consent")) return state;
      const updatedAt = deps.clock.now().toISOString();
      const stopped: PassState = { ...state, state: "stopped", pausedUntil: null, updatedAt };
      await deps.store.savePass(ref, stopped);
      return stopped;
    },

    async explainMore(ref) {
      const state = await loadState(ref);
      if (state === null) return null;
      const limit = state.limit + EXPLAIN_MORE_UNITS;
      const more = state.state === "done" && state.next < state.queue.length;
      const entry = entries.get(ref.scanId);
      if (!more && entry === undefined) {
        const raised = { ...state, limit };
        await deps.store.savePass(ref, raised);
        return raised;
      }
      return requeue(ref, state, more ? { limit, state: "queued" } : { limit });
    },

    async consentGranted() {
      for (const e of entries.values()) {
        if (e.state.state !== "awaiting_consent") continue;
        e.state = { ...e.state, state: "queued", firstUnitId: null };
        await save(e);
      }
      kick();
    },

    status: (ref) => entries.get(ref.scanId)?.state ?? null,

    async settled() {
      await new Promise((resolve) => setImmediate(resolve));
      if (loop === null || sleeping) return;
      await new Promise<void>((resolve) => waiters.push(resolve));
    },

    async close() {
      closed = true;
      for (const e of entries.values()) e.abort.abort();
      wake.abort();
      await loop;
    },
  };
}
