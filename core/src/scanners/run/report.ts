import { constants } from "node:fs";
import { type FileHandle, lstat, open } from "node:fs/promises";
import { errorCode } from "./verify.ts";

export type ReportRead =
  | { readonly state: "read"; readonly bytes: Uint8Array }
  | { readonly state: "missing" }
  | { readonly state: "too_large" }
  | { readonly state: "unreadable" };

// O_NOFOLLOW is POSIX only; on Windows the lstat check below refuses links instead.
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

// DESIGN.md §5.4: a report file is size-checked before it's read, and read once
export async function readReport(path: string, cap: number): Promise<ReportRead> {
  try {
    if (!(await lstat(path)).isFile()) return { state: "unreadable" };
  } catch (error) {
    return errorCode(error) === "ENOENT" ? { state: "missing" } : { state: "unreadable" };
  }

  let handle: FileHandle;
  try {
    handle = await open(path, READ_FLAGS);
  } catch {
    return { state: "unreadable" };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { state: "unreadable" };
    if (info.size > cap) return { state: "too_large" };
    return await readExactly(handle, info.size);
  } finally {
    await handle.close();
  }
}

async function readExactly(handle: FileHandle, expected: number): Promise<ReportRead> {
  const buffer = Buffer.alloc(expected + 1);
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await handle.read(buffer, size, buffer.length - size, size);
    if (bytesRead === 0) break;
    size += bytesRead;
  }
  if (size !== expected) return { state: "unreadable" };
  return { state: "read", bytes: buffer.subarray(0, size) };
}
