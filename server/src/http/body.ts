import { UPLOAD_LIMITS } from "@patchit/core/api/uploads";
import { apiError } from "./errors.ts";

// DESIGN.md §13.4: 1 MiB for a body (default), and an upload batch's own cap (§6.5)
export const BODY_LIMITS = {
  default: 1024 * 1024,
  upload: UPLOAD_LIMITS.maxBatchBytes,
} as const;
export type BodyLimit = keyof typeof BODY_LIMITS;

export type BodyRead = { ok: true; value: unknown } | { ok: false; response: Response };

const EMPTY = "Send a JSON body: {} when there's nothing to say.";

function invalid(message: string): BodyRead {
  return { ok: false, response: apiError("invalid_request", message) };
}

function tooLarge(cap: number): BodyRead {
  const mib = Math.round(cap / (1024 * 1024));
  return { ok: false, response: apiError("payload_too_large", `The body is over ${mib} MiB.`) };
}

// Streams the body and stops at the cap, so no request makes patchit hold more than it
export async function readJsonBody(request: Request, cap: number): Promise<BodyRead> {
  const length = request.headers.get("content-length");
  if (length !== null && Number(length) > cap) return tooLarge(cap);
  if (request.body === null) return invalid(EMPTY);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > cap) {
        await reader.cancel();
        return tooLarge(cap);
      }
      chunks.push(value);
    }
  } catch {
    return invalid("The body couldn't be read. Send it again.");
  }
  if (size === 0) return invalid(EMPTY);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
  } catch {
    return invalid("The body isn't valid UTF-8.");
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return invalid("The body isn't valid JSON.");
  }
}
