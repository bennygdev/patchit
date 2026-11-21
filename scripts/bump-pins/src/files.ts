import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { type FileHandle, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { findNetError } from "@patchit/core/net/errors";
import { errored, type Outcome, ok, refused } from "./checks.ts";

export type Obtained = { path: string; sha256: string; size: number; fromCache: boolean };

export type ObtainRequest = {
  readonly download: typeof fetch;
  readonly url: string;
  readonly name: string;
  readonly size: number;
  // A cached copy is used only when it has this SHA-256; downloads are hashed and returned as-is
  readonly expectedSha256: string | null;
  readonly dir: string;
  readonly cacheDirs: readonly string[];
};

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export async function obtainFile(req: ObtainRequest): Promise<Outcome<Obtained>> {
  if (!SAFE_NAME.test(req.name)) {
    return refused("assets", `Unsafe asset name ${JSON.stringify(req.name)}.`);
  }
  const dest = join(req.dir, req.name);
  for (const cacheDir of req.cacheDirs) {
    const cached = await fromCache(join(cacheDir, req.name), dest, req);
    if (cached !== null) return ok(cached);
  }
  return download(req, dest);
}

async function fromCache(
  source: string,
  dest: string,
  req: ObtainRequest,
): Promise<Obtained | null> {
  const stats = await stat(source).catch(() => null);
  if (stats === null || !stats.isFile() || stats.size !== req.size || req.expectedSha256 === null) {
    return null;
  }
  const copied = await writeHashed(dest, createReadStream(source), req.size);
  if (copied.ok && copied.value.sha256 === req.expectedSha256) {
    return { path: dest, ...copied.value, fromCache: true };
  }
  await rm(dest, { force: true });
  return null;
}

async function download(req: ObtainRequest, dest: string): Promise<Outcome<Obtained>> {
  let response: Response;
  try {
    response = await req.download(req.url, {
      headers: { accept: "application/octet-stream", "accept-encoding": "identity" },
    });
  } catch (error) {
    const reason = findNetError(error)?.message ?? "the request failed";
    return errored("download", `Couldn't download ${req.name} (${reason}).`);
  }
  if (response.status !== 200 || response.body === null) {
    await response.body?.cancel();
    return errored("download", `Downloading ${req.name} answered HTTP ${response.status}.`);
  }
  const length = response.headers.get("content-length");
  if (length !== null && length !== String(req.size)) {
    await response.body.cancel();
    return refused("local-hash", `${req.name} is ${length} bytes; GitHub lists ${req.size}.`);
  }
  const written = await writeHashed(dest, response.body, req.size);
  if (!written.ok) {
    await rm(dest, { force: true });
    return { ...written, message: `${req.name}: ${written.message}` };
  }
  return ok({ path: dest, ...written.value, fromCache: false });
}

type Hashed = { sha256: string; size: number };

// Streams into a new file, hashing as it writes, and refuses anything but the listed size
async function writeHashed(
  dest: string,
  body: AsyncIterable<Uint8Array>,
  size: number,
): Promise<Outcome<Hashed>> {
  let file: FileHandle;
  try {
    file = await open(dest, "wx", 0o600);
  } catch {
    return errored("download", "couldn't create the file in the temp folder.");
  }
  const hash = createHash("sha256");
  let received = 0;
  try {
    for await (const chunk of body) {
      received += chunk.byteLength;
      if (received > size) {
        return refused("local-hash", `more than the listed ${size} bytes arrived.`);
      }
      hash.update(chunk);
      await file.write(chunk);
    }
  } catch (error) {
    const reason = findNetError(error)?.message ?? "the transfer was cut off";
    return errored("download", `the transfer failed after ${received} bytes (${reason}).`);
  } finally {
    await file.close();
  }
  if (received !== size) return refused("local-hash", `only ${received} of ${size} bytes arrived.`);
  return ok({ sha256: hash.digest("hex"), size: received });
}
