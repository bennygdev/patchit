import { NetError } from "./errors.ts";
import type { RequestLife } from "./life.ts";

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

type Chunk = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>;

function tooLarge(purpose: string, host: string, maxBytes: number): NetError {
  const mib = Math.max(1, Math.round(maxBytes / (1024 * 1024)));
  const message = `${purpose}: the answer from ${host} is larger than ${mib} MiB, so it was refused.`;
  return new NetError("too_large", purpose, host, message);
}

function stopUpstream(reader: ReadableStreamDefaultReader<Uint8Array>, reason: unknown): void {
  reader.cancel(reason).catch(() => undefined);
}

// DESIGN.md §17.1: past the cap the body errors with too_large; it's never silently cut short
function cappedStream(
  upstream: ReadableStream<Uint8Array>,
  life: RequestLife,
  overCap: () => NetError,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const reader = upstream.getReader();
  let received = 0;
  const fail = (controller: ReadableStreamDefaultController<Uint8Array>, reason: unknown) => {
    life.abort(reason);
    stopUpstream(reader, reason);
    controller.error(reason);
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        let chunk: Chunk;
        try {
          chunk = await life.race(reader.read());
        } catch (error) {
          fail(controller, life.failure(error));
          return;
        }
        if (chunk.done) {
          life.end();
          controller.close();
          return;
        }
        received += chunk.value.byteLength;
        if (received > maxBytes) {
          fail(controller, overCap());
          return;
        }
        controller.enqueue(chunk.value);
      },
      cancel(reason) {
        life.abort(reason);
        stopUpstream(reader, reason);
      },
    },
    { highWaterMark: 0 },
  );
}

export function finalResponse(
  upstream: Response,
  life: RequestLife,
  purpose: string,
  maxBytes: number,
): Response {
  const init = {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: upstream.headers,
  };
  const overCap = () => tooLarge(purpose, life.host(), maxBytes);
  const declared = Number(upstream.headers.get("content-length") ?? "0");
  if (declared > maxBytes) {
    const reason = overCap();
    upstream.body?.cancel(reason).catch(() => undefined);
    throw reason;
  }
  if (upstream.body === null || NULL_BODY_STATUSES.has(upstream.status)) {
    upstream.body?.cancel().catch(() => undefined);
    life.end();
    return new Response(null, init);
  }
  return new Response(cappedStream(upstream.body, life, overCap, maxBytes), init);
}
