import type { DailyStatus } from "@patchit/core/api/doctor";
import type { DailyFile } from "../store/state-files.ts";
import { type RescanContext, rescanSafely } from "./rescan.ts";
import {
  DAY_MS,
  dueAt,
  MAX_SCAN_WAIT_MS,
  MAX_TIMER_MS,
  nodeTimers,
  POLL_MS,
  timerDelay,
} from "./schedule.ts";
import type { DailyDeps, DailyRepoResult, DailySummary } from "./types.ts";

export type DailyJob = {
  start(): Promise<void>;
  stop(): Promise<void>;
  runNow(): Promise<DailySummary>;
  status(): Promise<DailyStatus>;
};

type Running = { promise: Promise<DailySummary>; controller: AbortController; startedAt: Date };

// The §16.16 shape: a skipped repository is ok: false with its reason as the error
export function storedResult(result: DailyRepoResult): DailyFile["lastResult"][number] {
  return result.outcome === "scanned"
    ? { repoId: result.repoId, ok: true, scanId: result.scanId, error: null }
    : { repoId: result.repoId, ok: false, scanId: result.scanId, error: result.error };
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function createDailyJob(deps: DailyDeps): DailyJob {
  const timers = deps.timers ?? nodeTimers;
  let started = false;
  let cancelTimer: (() => void) | null = null;
  let running: Running | null = null;

  const readFile = async (): Promise<DailyFile | null> => {
    const read = await deps.store.daily.get();
    return read.kind === "ok" ? read.value : null;
  };

  const enabled = async (): Promise<boolean> =>
    (await deps.store.settings.load()).settings.daily.enabled;

  const refreshOsv = async (controller: AbortController): Promise<DailySummary["osvOffline"]> => {
    const { settings } = await deps.store.settings.load();
    if (settings.osv.mode !== "offline" || deps.refreshOsvOffline === undefined) return "not_used";
    try {
      const done = await deps.refreshOsvOffline(controller.signal);
      if (!done.ok) return "failed";
      await deps.store.osvDownload.put({ schema: 1, downloadedAt: done.downloadedAt });
      return "refreshed";
    } catch {
      return "failed";
    }
  };

  // DESIGN.md §14, in order: threat data, offline OSV databases, then each saved repository
  const execute = async (controller: AbortController, startedAt: Date): Promise<DailySummary> => {
    const signal = controller.signal;
    const threat = await deps.threat
      .refresh({ force: true, signal })
      .then((): DailySummary["threat"] => "refreshed")
      .catch((): DailySummary["threat"] => "failed");
    const osvOffline = await refreshOsv(controller).catch(() => "failed" as const);
    const ctx: RescanContext = {
      store: deps.store,
      queue: deps.queue,
      timers,
      now: deps.now,
      lookup: () => deps.threat.lookup(),
      githubConnected: deps.githubConnected,
      pollMs: deps.pollMs ?? POLL_MS,
      maxScanWaitMs: deps.maxScanWaitMs ?? MAX_SCAN_WAIT_MS,
      signal,
    };
    const { repos } = await deps.store.repos.list();
    const results: DailyRepoResult[] = [];
    let stopped = false;
    for (const repo of repos.filter((r) => r.dailyRescan)) {
      const result = signal.aborted ? "stopped" : await rescanSafely(ctx, repo);
      if (result === "stopped") {
        stopped = true;
        break;
      }
      results.push(result);
    }
    if (!stopped) {
      await deps.store.daily.put({
        schema: 1,
        lastRunAt: startedAt.toISOString(),
        nextRunAt: iso(startedAt.getTime() + DAY_MS),
        lastResult: results.map(storedResult),
      });
    }
    return {
      startedAt: startedAt.toISOString(),
      finishedAt: deps.now().toISOString(),
      stopped,
      threat,
      osvOffline,
      results,
    };
  };

  const begin = (): Running => {
    clearTimer();
    const controller = new AbortController();
    const startedAt = deps.now();
    const promise = execute(controller, startedAt).then(async (summary) => {
      if (!summary.stopped) await Promise.resolve(deps.onRunFinished?.(summary)).catch(() => {});
      return summary;
    });
    const run: Running = { promise, controller, startedAt };
    running = run;
    // Re-armed only after a run ends, so a long run can't stack timers or overlap the next
    void promise
      .catch(() => undefined)
      .finally(() => {
        if (running === run) running = null;
        if (started) void arm();
      });
    return run;
  };

  const clearTimer = (): void => {
    cancelTimer?.();
    cancelTimer = null;
  };

  const setTimer = (ms: number): void => {
    clearTimer();
    cancelTimer = timers.set(() => void tick(), ms);
  };

  // A failed read retries within the hour, so the job never stops by itself
  const arm = async (): Promise<void> => {
    try {
      const file = await readFile();
      if (!started || running !== null) return;
      setTimer(timerDelay(dueAt(file?.lastRunAt ?? null, deps.now()), deps.now()));
    } catch {
      if (started && running === null) setTimer(MAX_TIMER_MS);
    }
  };

  // While turned off, the job looks again within the hour (DESIGN.md §14, daily.enabled)
  const tick = async (): Promise<void> => {
    cancelTimer = null;
    if (!started || running !== null) return;
    try {
      const [file, on] = await Promise.all([readFile(), enabled()]);
      if (!started || running !== null) return;
      if (!on) setTimer(MAX_TIMER_MS);
      else if (dueAt(file?.lastRunAt ?? null, deps.now()) <= deps.now().getTime()) begin();
      else await arm();
    } catch {
      if (started && running === null) setTimer(MAX_TIMER_MS);
    }
  };

  return {
    async start() {
      if (started) return;
      started = true;
      await arm();
    },
    async stop() {
      started = false;
      clearTimer();
      const run = running;
      if (run === null) return;
      run.controller.abort();
      await run.promise.catch(() => undefined);
    },
    runNow() {
      return (running ?? begin()).promise;
    },
    async status() {
      const [file, on] = await Promise.all([readFile(), enabled()]);
      const due =
        running !== null
          ? running.startedAt.getTime() + DAY_MS
          : dueAt(file?.lastRunAt ?? null, deps.now());
      return {
        enabled: on,
        running: running !== null,
        lastRunAt: file?.lastRunAt ?? null,
        nextRunAt: on && started ? iso(Math.max(due, deps.now().getTime())) : null,
        lastResult: file?.lastResult ?? [],
      };
    },
  };
}
