import type { StartTimer } from "./life.ts";

export type Route = (request: Request) => Response | Promise<Response>;

export type FakeFetch = { readonly fetch: typeof fetch; readonly calls: Request[] };

export function fakeFetch(route: Route): FakeFetch {
  const calls: Request[] = [];
  const fetchFake: typeof fetch = async (input, init) => {
    const request =
      input instanceof Request && init === undefined ? input : new Request(input, init);
    calls.push(request);
    return route(request);
  };
  return { fetch: fetchFake, calls };
}

export function redirectTo(location: string, status = 302): Response {
  return new Response("moved", { status, headers: { location } });
}

export type FakeTimer = {
  readonly startTimer: StartTimer;
  readonly fire: () => void;
  readonly active: () => number;
  readonly delays: () => number[];
};

export function fakeTimer(): FakeTimer {
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let nextId = 0;
  const startTimer: StartTimer = (callback, ms) => {
    const id = nextId++;
    timers.set(id, { callback, ms });
    return () => timers.delete(id);
  };
  return {
    startTimer,
    fire() {
      for (const [id, timer] of [...timers]) {
        timers.delete(id);
        timer.callback();
      }
    },
    active: () => timers.size,
    delays: () => [...timers.values()].map((timer) => timer.ms),
  };
}

export type FakeBody = {
  readonly stream: ReadableStream<Uint8Array>;
  readonly cancelled: () => boolean;
};

// Sends the chunks, then either ends or stalls until cancelled
export function fakeBody(chunks: Uint8Array[], ends: boolean): FakeBody {
  let index = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index++];
      if (chunk !== undefined) controller.enqueue(chunk);
      else if (ends) controller.close();
      else return new Promise<void>(() => undefined);
    },
    cancel() {
      cancelled = true;
    },
  });
  return { stream, cancelled: () => cancelled };
}

// Turns a hang into a failure, so a broken timeout or abort can't stall the test run
export function settlesSoon<T>(promise: Promise<T>, ms = 2000): Promise<T> {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`still pending after ${ms} ms`)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(handle));
}

export function bytes(length: number): Uint8Array {
  return new Uint8Array(length).fill(0x61);
}
