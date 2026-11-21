import { createDailyJob, type DailyJob } from "../../../src/daily/job.ts";
import type { DailyDeps, DailySummary } from "../../../src/daily/types.ts";
import type { RepoFile } from "../../../src/store/repos.ts";
import type { Store, StoreOptions } from "../../../src/store/store.ts";
import { withStore } from "../store/temp.ts";
import { type Behaviour, FakeQueue, FakeThreat, FakeTime, waitUntil } from "./fakes.ts";

export const POLL = 5_000;
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;

export const repoIds = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
  "44444444-4444-4444-8444-444444444444",
] as const;

export type Harness = {
  store: Store;
  root: string;
  time: FakeTime;
  threat: FakeThreat;
  queue: FakeQueue;
  job: DailyJob;
  summaries: DailySummary[];
  github: { connected: boolean };
  waitForRuns(count: number): Promise<void>;
};

export type Before = (store: Store, time: FakeTime) => Promise<void>;

export type HarnessOptions = {
  repos?: RepoFile[];
  behaviour?: (repoId: string) => Behaviour;
  kevCves?: string[];
  deps?: Partial<DailyDeps>;
  store?: Partial<StoreOptions>;
  before?: Before;
};

export function localAt(id: string, createdAt: string, dailyRescan = true): RepoFile {
  return {
    schema: 1,
    id,
    kind: "local",
    label: `folder-${id.slice(0, 4)}`,
    createdAt,
    dailyRescan,
    local: { path: `/home/someone/src/${id.slice(0, 4)}` },
  };
}

// A temp data folder with a real store, a fake clock, fake threat data and a fake scan queue
export async function withDaily(
  options: HarnessOptions,
  run: (h: Harness) => Promise<void>,
): Promise<void> {
  const time = new FakeTime();
  await withStore(
    async (store, root) => {
      for (const repo of options.repos ?? []) {
        if (!(await store.repos.put(repo)).ok) throw new Error("the test repo wasn't saved");
      }
      await options.before?.(store, time);
      const threat = new FakeThreat(options.kevCves);
      const queue = new FakeQueue(store, time, options.behaviour);
      const summaries: DailySummary[] = [];
      const github = { connected: true };
      const job = createDailyJob({
        store,
        threat,
        queue,
        githubConnected: async () => github.connected,
        now: time.now,
        timers: time.timers,
        pollMs: POLL,
        onRunFinished: (summary) => {
          summaries.push(summary);
        },
        ...options.deps,
      });
      const waitForRuns = (count: number): Promise<void> =>
        waitUntil(() => summaries.length >= count, `${count} daily run(s)`);
      try {
        await run({ store, root, time, threat, queue, job, summaries, github, waitForRuns });
      } finally {
        await job.stop();
      }
    },
    { now: time.now, ...options.store },
  );
}
