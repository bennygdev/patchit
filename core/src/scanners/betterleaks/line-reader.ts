import { constants } from "node:fs";
import { type FileHandle, lstat, open, realpath } from "node:fs/promises";
import { isUnder } from "../../source/paths/contain.ts";
import { MAX_TARGET_MEGABYTES } from "./args.ts";

export const LINE_BYTES_MAX = 64 * 1024;
const FILE_BYTES_MAX = MAX_TARGET_MEGABYTES * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;

// O_NOFOLLOW is POSIX only; on Windows the lstat check refuses links instead.
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

async function openUnder(root: string, diskPath: string): Promise<FileHandle | null> {
  try {
    if (!(await lstat(diskPath)).isFile()) return null;
    if (!isUnder(await realpath(root), await realpath(diskPath))) return null;
    return await open(diskPath, READ_FLAGS);
  } catch {
    return null;
  }
}

// DESIGN.md §3.10: only the wanted lines, for the marker check; callers never keep the text
export async function readLines(
  root: string,
  diskPath: string,
  wanted: ReadonlySet<number>,
): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  const last = Math.max(0, ...wanted);
  if (last === 0) return found;
  const handle = await openUnder(root, diskPath);
  if (handle === null) return found;
  try {
    await scan(handle, wanted, last, found);
  } catch {
    found.clear();
  } finally {
    await handle.close();
  }
  return found;
}

async function scan(
  handle: FileHandle,
  wanted: ReadonlySet<number>,
  last: number,
  found: Map<number, string>,
): Promise<void> {
  const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
  const decoder = new TextDecoder("utf-8");
  let line = 1;
  let parts: Buffer[] = [];
  let size = 0;
  let total = 0;
  const keep = (bytes: Buffer) => {
    if (!wanted.has(line) || size >= LINE_BYTES_MAX) return;
    const piece = Buffer.from(bytes.subarray(0, LINE_BYTES_MAX - size));
    parts.push(piece);
    size += piece.length;
  };
  const endLine = () => {
    if (wanted.has(line)) found.set(line, decoder.decode(Buffer.concat(parts, size)));
    parts = [];
    size = 0;
    line++;
  };
  while (line <= last && total < FILE_BYTES_MAX) {
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
    if (bytesRead === 0) break;
    total += bytesRead;
    let start = 0;
    for (let i = 0; i < bytesRead && line <= last; i++) {
      if (buffer[i] !== NEWLINE) continue;
      keep(buffer.subarray(start, i));
      endLine();
      start = i + 1;
    }
    if (line <= last) keep(buffer.subarray(start, bytesRead));
  }
  if (line <= last && size > 0) endLine();
}
