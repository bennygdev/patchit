import type { StoredExplanation } from "../../../src/ai/explanations.ts";
import type { PassClock } from "../../../src/ai/pass/clock.ts";
import { type AiProgress, createPassRunner, type PassRunner } from "../../../src/ai/pass/runner.ts";
import { type PassState, passState } from "../../../src/ai/pass/state.ts";
import type { PassRef, PassStore, PassUnit } from "../../../src/ai/pass/step.ts";
import type { AiSettings } from "../../../src/ai/providers.ts";
import type { StdinScanner } from "./betterleaks.ts";
import { type Answer, type FakeProvider, fakeProvider } from "./providers.ts";
import { type Harness, harness } from "./service.ts";
import { aiSettings, consentFor, scenario } from "./units.ts";

// A clock that moves only when the test says so
export type FakeClock = PassClock & {
  readonly advance: (ms: number) => void;
  readonly pending: () => number[];
};

export function fakeClock(start = "2026-11-21T05:00:00Z"): FakeClock {
  let now = Date.parse(start);
  const waits: { at: number; done: (elapsed: boolean) => void }[] = [];
  const take = (w: (typeof waits)[number]) => waits.splice(waits.indexOf(w), 1);
  return {
    now: () => new Date(now),
    wait: (ms, signal) =>
      new Promise<boolean>((resolve) => {
        if (signal.aborted) return resolve(false);
        const w = { at: now + ms, done: resolve };
        waits.push(w);
        signal.addEventListener(
          "abort",
          () => {
            if (waits.includes(w)) take(w);
            resolve(false);
          },
          { once: true },
        );
      }),
    advance: (ms) => {
      now += ms;
      for (const w of waits.filter((x) => x.at <= now)) {
        take(w);
        w.done(true);
      }
    },
    pending: () => waits.map((w) => w.at - now),
  };
}

// Stands in for the scan file's `ai` field and explanations.json; every save is checked with zod
export type MemoryStore = PassStore & {
  readonly passes: Map<string, PassState>;
  readonly explanations: Map<string, StoredExplanation>;
  readonly saves: PassState[];
  unitsOf: (ref: PassRef) => readonly PassUnit[] | null;
};

export function memoryStore(units: readonly PassUnit[]): MemoryStore {
  const store: MemoryStore = {
    passes: new Map(),
    explanations: new Map(),
    saves: [],
    unitsOf: () => units,
    loadPass: async (ref) => store.passes.get(ref.scanId) ?? null,
    savePass: async (ref, state) => {
      const checked = passState.parse(state);
      store.passes.set(ref.scanId, checked);
      store.saves.push(checked);
    },
    units: async (ref) => store.unitsOf(ref),
    readExplanation: async (repoId, unitId) =>
      store.explanations.get(`${repoId}/${unitId}`) ?? null,
    writeExplanation: async (repoId, unitId, record) => {
      store.explanations.set(`${repoId}/${unitId}`, record);
    },
  };
  return store;
}

export const REF: PassRef = {
  repoId: "11111111-1111-4111-8111-111111111111",
  scanId: "22222222-2222-4222-8222-222222222222",
};

export type PassSetup = {
  readonly fake: FakeProvider;
  readonly h: Harness;
  readonly store: MemoryStore;
  readonly clock: FakeClock;
  readonly runner: PassRunner;
  readonly units: readonly PassUnit[];
  readonly progress: AiProgress[];
};

export type PassOptions = {
  readonly answers?: Answer[];
  readonly settings?: Partial<AiSettings>;
  readonly store?: MemoryStore;
  readonly clock?: FakeClock;
  readonly env?: Record<string, string>;
};

// The scenario's three units (package, secret file, workflow file) behind a runner
export async function passSetup(scanner: StdinScanner, o: PassOptions = {}): Promise<PassSetup> {
  const units = scenario().all.map((input) => ({ unitId: input.unit.unitId, input }));
  const clock = o.clock ?? fakeClock();
  const fake = fakeProvider(o.answers ?? []);
  const settings = aiSettings({
    consents: [consentFor("anthropic", "https://api.anthropic.com")],
    ...o.settings,
  });
  const h = await harness({
    fake,
    redact: scanner.redact,
    settings,
    now: clock.now,
    ...(o.env === undefined ? {} : { env: o.env }),
  });
  const store = o.store ?? memoryStore(units);
  const progress: AiProgress[] = [];
  const runner = createPassRunner({
    service: h.service,
    settings: async () => h.settings,
    store,
    clock,
    onProgress: (_ref, p) => void progress.push(p),
  });
  return { fake, h, store, clock, runner, units, progress };
}
