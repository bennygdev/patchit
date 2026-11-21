import type { Subscriber } from "./events.ts";

// DESIGN.md §16.10: a comment line every 15 seconds keeps the connection open (default)
export const PING_MS = 15_000;
const PING = ": ping\n\n";

const HEADERS = { "content-type": "text/event-stream", "cache-control": "no-store" };

// A text/event-stream body fed by a subscription; closing either side ends both
export function sseResponse(
  attach: (subscriber: Subscriber) => (() => void) | null,
  pingMs = PING_MS,
): Response {
  const encoder = new TextEncoder();
  let detach: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let closed = false;
  const stop = () => {
    closed = true;
    if (timer !== null) clearInterval(timer);
    detach?.();
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const subscriber: Subscriber = {
        send(text) {
          if (!closed) controller.enqueue(encoder.encode(text));
        },
        close() {
          if (closed) return;
          stop();
          controller.close();
        },
      };
      detach = attach(subscriber);
      if (closed) return;
      timer = setInterval(() => subscriber.send(PING), pingMs);
      timer.unref();
    },
    cancel: stop,
  });
  return new Response(body, { status: 200, headers: HEADERS });
}

// A finished scan's whole stream, sent at once
export function sseText(text: string): Response {
  return new Response(text, { status: 200, headers: HEADERS });
}
