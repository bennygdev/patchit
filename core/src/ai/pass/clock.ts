import { setTimeout as delay } from "node:timers/promises";

// DESIGN.md §10.7 (defaults): 30 seconds doubling to 15 minutes; two retries for 5xx and network
export const RATE_LIMIT_FIRST_BACKOFF_MS = 30_000;
export const RATE_LIMIT_MAX_BACKOFF_MS = 15 * 60_000;
export const SERVER_RETRY_DELAYS_MS: readonly number[] = Object.freeze([10_000, 30_000]);

export function nextBackoff(previousMs: number): number {
  if (previousMs <= 0) return RATE_LIMIT_FIRST_BACKOFF_MS;
  return Math.min(previousMs * 2, RATE_LIMIT_MAX_BACKOFF_MS);
}

export type PassClock = {
  readonly now: () => Date;
  // Resolves true when the time has passed, false when the signal stopped the wait
  readonly wait: (ms: number, signal: AbortSignal) => Promise<boolean>;
};

export const systemClock: PassClock = {
  now: () => new Date(),
  wait: async (ms, signal) => {
    try {
      await delay(ms, undefined, { signal, ref: false });
      return true;
    } catch {
      return false;
    }
  },
};
