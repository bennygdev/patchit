import { NetError } from "./errors.ts";

export type StartTimer = (callback: () => void, ms: number) => () => void;

export const startRealTimer: StartTimer = (callback, ms) => {
  const handle = setTimeout(callback, ms);
  handle.unref();
  return () => clearTimeout(handle);
};

export type RequestLife = {
  readonly signal: AbortSignal;
  readonly host: () => string;
  moveTo: (host: string) => void;
  end: () => void;
  abort: (reason: unknown) => void;
  failure: (error: unknown) => unknown;
  race: <T>(promise: Promise<T>) => Promise<T>;
};

type LifeStart = {
  purpose: string;
  host: string;
  callerSignal: AbortSignal;
  timeoutMs: number;
  startTimer: StartTimer;
};

const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,39}$/;

function causeCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : null;
  const code = typeof cause === "object" && cause !== null ? Reflect.get(cause, "code") : null;
  return typeof code === "string" && ERROR_CODE.test(code) ? code : null;
}

// One timeout covers the whole request, redirects and body included, beside the caller's signal
export function startLife(start: LifeStart): RequestLife {
  const { purpose, timeoutMs } = start;
  const controller = new AbortController();
  const signal = AbortSignal.any([start.callerSignal, controller.signal]);
  let host = start.host;
  let ended = false;
  const cancelTimer = start.startTimer(() => {
    const seconds = Math.round(timeoutMs / 1000);
    const message = `${purpose}: ${host} didn't finish within ${seconds} seconds. Try again later.`;
    controller.abort(new NetError("timeout", purpose, host, message));
  }, timeoutMs);

  const end = () => {
    if (ended) return;
    ended = true;
    cancelTimer();
  };

  return {
    signal,
    host: () => host,
    moveTo(next) {
      host = next;
    },
    end,
    abort(reason) {
      end();
      controller.abort(reason);
    },
    failure(error) {
      if (signal.aborted) return signal.reason;
      if (error instanceof NetError) return error;
      const code = causeCode(error);
      const detail = code === null ? "" : ` (${code})`;
      const message = `${purpose}: couldn't reach ${host}${detail}. Check the connection and try again.`;
      return new NetError("network", purpose, host, message);
    },
    race(promise) {
      if (signal.aborted) {
        promise.catch(() => undefined);
        return Promise.reject(signal.reason);
      }
      return new Promise((resolve, reject) => {
        const onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
          (value) => {
            signal.removeEventListener("abort", onAbort);
            resolve(value);
          },
          (error: unknown) => {
            signal.removeEventListener("abort", onAbort);
            reject(error);
          },
        );
      });
    },
  };
}
