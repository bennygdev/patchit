import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { type Failure, fail } from "./failure.ts";

export const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

export type DownloadRequest = {
  fetch: typeof fetch;
  url: string;
  size: number;
  sha256: string;
  dest: string;
  timeoutMs?: number;
};

// DESIGN.md §4.3: stream to a new 0600 file, hashing as it writes; the size and hash are pinned
export async function downloadVerified(req: DownloadRequest): Promise<{ ok: true } | Failure> {
  const signal = AbortSignal.timeout(req.timeoutMs ?? DOWNLOAD_TIMEOUT_MS);
  let response: Response;
  try {
    response = await req.fetch(req.url, {
      signal,
      headers: { accept: "application/octet-stream", "accept-encoding": "identity" },
    });
  } catch (error) {
    if (signal.aborted) return timedOut();
    const reason = error instanceof Error ? error.message : "unknown error";
    return fail("network", `The download failed (${reason}). Check the network and try again.`);
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return fail("http_status", `The download answered HTTP ${response.status}.`);
  }
  const length = response.headers.get("content-length");
  if (length !== null && length !== String(req.size)) {
    await response.body?.cancel();
    return fail("size_mismatch", `The download isn't the pinned ${req.size} bytes.`);
  }
  if (response.body === null) return fail("truncated", "The download had no body.");

  let file: FileHandle;
  try {
    file = await open(req.dest, "wx", 0o600);
  } catch {
    await response.body.cancel();
    return fail("io", "Couldn't create the download file. Check the data folder is writable.");
  }
  const hash = createHash("sha256");
  let received = 0;
  try {
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > req.size) {
        return fail("size_mismatch", `More than the pinned ${req.size} bytes arrived.`);
      }
      hash.update(chunk);
      const written = await file.write(chunk).catch(() => null);
      if (written === null) {
        return fail("io", "Couldn't write the download. Check there's free space.");
      }
    }
  } catch {
    // Headers arrived, so a failure now means the body was cut off
    return signal.aborted ? timedOut() : truncated(received, req.size);
  } finally {
    await file.close();
  }
  if (received < req.size) return truncated(received, req.size);
  if (hash.digest("hex") !== req.sha256) {
    return fail("hash_mismatch", "The download doesn't match its pinned SHA-256.");
  }
  return { ok: true };
}

function timedOut(): Failure {
  return fail("timeout", "The download took too long and was stopped.");
}

function truncated(received: number, size: number): Failure {
  return fail("truncated", `The download ended early: ${received} of ${size} bytes.`);
}
