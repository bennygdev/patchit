import type { Timers } from "./types.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;
// The timer wakes at least hourly, so a late run after sleep or a re-enabled job isn't a day out
export const MAX_TIMER_MS = 60 * 60 * 1000;
export const POLL_MS = 5_000;
export const MAX_SCAN_WAIT_MS = 6 * 60 * 60 * 1000;

export const nodeTimers: Timers = {
  set(run, ms) {
    const handle = setTimeout(run, ms);
    handle.unref();
    return () => clearTimeout(handle);
  },
};

// DESIGN.md §14: due when the last run was 24 hours ago or more; a run "in the future" is due too
export function dueAt(lastRunAt: string | null, now: Date): number {
  if (lastRunAt === null) return now.getTime();
  const last = new Date(lastRunAt).getTime();
  if (!Number.isFinite(last) || last > now.getTime()) return now.getTime();
  return last + DAY_MS;
}

export function timerDelay(due: number, now: Date): number {
  return Math.min(Math.max(0, due - now.getTime()), MAX_TIMER_MS);
}

// Resolves after ms, or at once when the signal aborts; never rejects
export function pause(timers: Timers, ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      cancel();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const cancel = timers.set(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
