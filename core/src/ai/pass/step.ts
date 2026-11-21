import type { ApiErrorBody } from "../../api/errors.ts";
import type { CallFailure } from "../call.ts";
import type { AiFailure } from "../config.ts";
import { failureMessage, recordOf, type UnitOutcome } from "../explain.ts";
import { isUnchanged, keepOrReplace, type StoredExplanation } from "../explanations.ts";
import type { PayloadInput } from "../payload.ts";
import { inputHashOf, type Prepared } from "../prepare.ts";
import type { AiSettings } from "../providers.ts";
import type { AiService, Ready } from "../service.ts";
import { nextBackoff, type PassClock, SERVER_RETRY_DELAYS_MS } from "./clock.ts";
import { type PassState, sentOf } from "./state.ts";

export type PassRef = { readonly repoId: string; readonly scanId: string };
export type PassUnit = { readonly unitId: string; readonly input: PayloadInput };

// The server's storage (DESIGN.md §12.3); the pass never touches files itself
export interface PassStore {
  loadPass(ref: PassRef): Promise<PassState | null>;
  savePass(ref: PassRef, state: PassState): Promise<void>;
  // The scan's open units in unit rank order, from the stored scan; null when it's gone
  units(ref: PassRef): Promise<readonly PassUnit[] | null>;
  readExplanation(repoId: string, unitId: string): Promise<StoredExplanation | null>;
  writeExplanation(repoId: string, unitId: string, record: StoredExplanation): Promise<void>;
}

export type StepDeps = {
  readonly service: AiService;
  readonly settings: () => Promise<AiSettings>;
  readonly store: PassStore;
  readonly clock: PassClock;
  // Marks the runner as waiting on the clock while a 5xx retry backs off
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<boolean>;
};

export type Entry = {
  readonly ref: PassRef;
  state: PassState;
  units: Map<string, PassUnit> | null;
  abort: AbortController;
  readonly save: (entry: Entry) => Promise<void>;
};

const errorOf = (f: AiFailure): ApiErrorBody => ({ code: f.code, message: f.message });

const CYBER_POLICY: ApiErrorBody = {
  code: "upstream_error",
  message:
    "OpenAI flagged a request under its cybersecurity policy (cyber_policy), so patchit stopped the automatic pass: repeated hits can revoke access. Explain units one at a time, or use another provider.",
};

async function settle(e: Entry, patch: Partial<PassState>, now: Date): Promise<void> {
  e.state = { ...e.state, ...patch, updatedAt: now.toISOString() };
  await e.save(e);
}

type Advance = "explained" | "declined" | "failed" | "skipped";

const COUNT: Readonly<Record<Advance, (s: PassState) => Partial<PassState>>> = {
  explained: (s) => ({ explained: s.explained + 1 }),
  declined: (s) => ({ declined: s.declined + 1 }),
  failed: (s) => ({ failed: s.failed + 1 }),
  skipped: (s) => ({ skipped: s.skipped + 1 }),
};

async function advance(e: Entry, how: Advance, now: Date, patch: Partial<PassState> = {}) {
  const s = e.state;
  await settle(e, { ...COUNT[how](s), next: s.next + 1, retries: 0, ...patch }, now);
}

async function unitsOf(e: Entry, store: PassStore): Promise<Map<string, PassUnit> | null> {
  if (e.units !== null) return e.units;
  const list = await store.units(e.ref);
  e.units = list === null ? null : new Map(list.map((u) => [u.unitId, u]));
  return e.units;
}

type Sent = { prepared: Prepared; ready: Ready; previous: StoredExplanation | null };

// DESIGN.md §10.7: what each failed call means for the pass
async function onFailure(e: Entry, failure: CallFailure, sent: Sent, deps: StepDeps) {
  const now = deps.clock.now();
  const s = e.state;
  const record = () =>
    keepOrReplace(
      sent.previous,
      recordOf(
        { kind: "failed", model: sent.ready.resolved.model, failure },
        sent.prepared,
        sent.ready.resolved,
        now,
      ),
    );
  switch (failure.kind) {
    case "aborted":
      return;
    case "rate_limited": {
      const waitMs = failure.retryAfterMs ?? nextBackoff(s.backoffMs);
      const backoffMs = failure.retryAfterMs === null ? waitMs : s.backoffMs;
      const pausedUntil = new Date(now.getTime() + waitMs).toISOString();
      return settle(e, { state: "paused_rate_limit", pausedUntil, backoffMs }, now);
    }
    case "key_rejected":
    case "no_credit":
    case "not_allowed":
      return settle(
        e,
        { state: "failed", error: { code: "upstream_error", message: failureMessage(failure) } },
        now,
      );
    case "server": {
      const delay = SERVER_RETRY_DELAYS_MS[s.retries];
      if (delay !== undefined) {
        await settle(e, { retries: s.retries + 1 }, now);
        await deps.sleep(delay, e.abort.signal);
        return;
      }
      await deps.store.writeExplanation(e.ref.repoId, s.queue[s.next] ?? "", record());
      return advance(e, "failed", now);
    }
    case "request_refused":
      await deps.store.writeExplanation(e.ref.repoId, s.queue[s.next] ?? "", record());
      return advance(e, "failed", now);
  }
}

async function onOutcome(e: Entry, outcome: UnitOutcome, sent: Sent, deps: StepDeps) {
  if (outcome.kind === "failed") return onFailure(e, outcome.failure, sent, deps);
  const now = deps.clock.now();
  const unit = e.state.queue[e.state.next] ?? "";
  const record = recordOf(outcome, sent.prepared, sent.ready.resolved, now);
  await deps.store.writeExplanation(e.ref.repoId, unit, keepOrReplace(sent.previous, record));
  if (outcome.kind === "explained") return advance(e, "explained", now, { backoffMs: 0 });
  if (outcome.kind === "invalid") return advance(e, "failed", now);
  // DESIGN.md §10.9: after a cyber_policy error the pass stops and says why
  const stop = outcome.stopsPass ? { state: "failed" as const, error: CYBER_POLICY } : {};
  return advance(e, "declined", now, stop);
}

// One turn of the pass: settings, key and consent checked afresh, then at most one unit
export async function step(e: Entry, deps: StepDeps): Promise<void> {
  const gone = () => e.abort.signal.aborted;
  const ai = await deps.settings();
  if (gone()) return;
  const now = deps.clock.now();
  if (!ai.autoExplain) return settle(e, { state: "off" }, now);
  if (ai.provider === null) return settle(e, { state: "no_provider" }, now);
  const r = await deps.service.ready();
  if (gone()) return;
  if (!r.ok) return settle(e, { state: "failed", error: errorOf(r) }, now);
  const ready = r.value;
  const s = e.state;
  const who = { provider: ready.resolved.provider, model: ready.resolved.model };
  if (!ready.consented) {
    return settle(
      e,
      { ...who, state: "awaiting_consent", firstUnitId: s.queue[s.next] ?? null },
      now,
    );
  }
  const unitId = s.queue[s.next];
  if (unitId === undefined || sentOf(s) >= s.limit)
    return settle(e, { ...who, state: "done" }, now);
  if (s.state !== "running" || s.provider !== who.provider || s.model !== who.model) {
    await settle(e, { ...who, state: "running", firstUnitId: null, error: null }, now);
  }
  const units = await unitsOf(e, deps.store);
  if (gone()) return;
  if (units === null) return settle(e, { state: "stopped" }, now);
  const unit = units.get(unitId);
  const previous = await deps.store.readExplanation(e.ref.repoId, unitId);
  if (gone()) return;
  if (unit === undefined || isUnchanged(previous, inputHashOf(unit.input, ready.resolved))) {
    return advance(e, "skipped", now);
  }
  const prepared = await deps.service.prepare(unit.input, ready);
  if (gone()) return;
  if (!prepared.ok && prepared.code === "scanner_unavailable") {
    return settle(e, { state: "failed", error: errorOf(prepared) }, now);
  }
  if (!prepared.ok) return advance(e, "failed", now);
  const outcome = await deps.service.send(prepared.value, ready, e.abort.signal);
  if (gone()) return;
  return onOutcome(e, outcome, { prepared: prepared.value, ready, previous }, deps);
}
