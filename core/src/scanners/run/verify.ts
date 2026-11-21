import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";
import { isAbsolute } from "node:path";

export type BinaryCheck =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "missing" | "not_a_file" | "unreadable" | "changed";
      readonly message: string;
    };

const SHA256_HEX = /^[0-9a-f]{64}$/;
const CHUNK_BYTES = 1024 * 1024;

// DESIGN.md §4.5: hash the binary itself before every spawn and compare with the pinned value
export async function verifyBinary(path: string, expectedSha256: string): Promise<BinaryCheck> {
  if (!isAbsolute(path)) throw new Error("binary path must be absolute");
  if (!SHA256_HEX.test(expectedSha256)) throw new Error("expected SHA-256 must be 64 hex digits");

  let handle: FileHandle;
  try {
    handle = await open(path, "r");
  } catch (error) {
    return openFailure(error);
  }
  try {
    if (!(await handle.stat()).isFile()) return refuse("not_a_file", "scanner path isn't a file");
    const actual = await sha256Of(handle);
    if (actual !== expectedSha256) return refuse("changed", "scanner file changed since install");
    return { ok: true };
  } finally {
    await handle.close();
  }
}

async function sha256Of(handle: FileHandle): Promise<string> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
  for (;;) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
    if (bytesRead === 0) return hash.digest("hex");
    hash.update(buffer.subarray(0, bytesRead));
  }
}

function openFailure(error: unknown): BinaryCheck {
  const code = errorCode(error);
  if (code === "ENOENT" || code === "ENOTDIR") return refuse("missing", "scanner file is missing");
  if (code === "EISDIR") return refuse("not_a_file", "scanner path isn't a file");
  return refuse("unreadable", `couldn't read the scanner file (${code ?? "unknown error"})`);
}

const refuse = (reason: Exclude<BinaryCheck, { ok: true }>["reason"], message: string) =>
  ({ ok: false, reason, message }) as const;

export function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  return typeof error.code === "string" ? error.code : undefined;
}
