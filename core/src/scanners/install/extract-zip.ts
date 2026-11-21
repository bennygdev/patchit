import { crc32, inflateRawSync } from "node:zlib";
import { checkEntryName } from "./entry-name.ts";
import { type Extracted, fail, isTooLarge, quote, tooLarge } from "./failure.ts";
import { METHOD_STORED, readZipDirectory, type ZipEntry } from "./zip-directory.ts";

const UNIX_HOSTS = new Set([3, 19]);
const TYPE_MASK = 0o170000;
const TYPE_FILE = 0o100000;
const TYPE_DIR = 0o040000;
const DOS_DIR = 0x10;

// DESIGN.md §4.4: every entry is checked, then only the pinned one is inflated, under the cap
export function extractZipEntry(zip: Buffer, wanted: string, cap: number): Extracted {
  const directory = readZipDirectory(zip);
  if (!directory.ok) return directory;
  let pinned: ZipEntry | null = null;
  for (const entry of directory.entries) {
    const name = checkEntryName(entry.name);
    if (!name.ok) {
      return fail("unsafe_entry", `Archive refused: entry ${quote(entry.name)} ${name.reason}.`);
    }
    const kind = entryKind(entry, name.isDir);
    if (kind === "other") {
      return fail("unsafe_entry", `Archive refused: ${quote(entry.name)} is a link or device.`);
    }
    if (name.canonical !== wanted) continue;
    if (pinned !== null) return fail("entry_duplicate", `${quote(wanted)} appears twice.`);
    if (kind !== "file") return fail("entry_not_file", `${quote(wanted)} isn't a file.`);
    pinned = entry;
  }
  if (pinned === null) return fail("entry_missing", `The archive has no ${quote(wanted)}.`);
  return inflate(zip, pinned, cap);
}

// Unix-made zips keep the file type in the high bits; only files and folders are allowed
function entryKind(entry: ZipEntry, namedAsDir: boolean): "file" | "dir" | "other" {
  const unixType = UNIX_HOSTS.has(entry.madeBy >>> 8)
    ? (entry.externalAttrs >>> 16) & TYPE_MASK
    : 0;
  if (unixType !== 0 && unixType !== TYPE_FILE && unixType !== TYPE_DIR) return "other";
  const dosDir = !UNIX_HOSTS.has(entry.madeBy >>> 8) && (entry.externalAttrs & DOS_DIR) !== 0;
  return namedAsDir || unixType === TYPE_DIR || dosDir ? "dir" : "file";
}

function inflate(zip: Buffer, entry: ZipEntry, cap: number): Extracted {
  if (entry.size > cap) return tooLarge(cap);
  const data = zip.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
  let bytes: Buffer;
  if (entry.method === METHOD_STORED) {
    bytes = Buffer.from(data);
  } else {
    try {
      bytes = inflateRawSync(data, { maxOutputLength: cap });
    } catch (error) {
      if (isTooLarge(error)) return tooLarge(cap);
      return fail("bad_archive", `The data of ${quote(entry.name)} is corrupt.`);
    }
  }
  if (bytes.length !== entry.size) {
    return fail("header_mismatch", `${quote(entry.name)} isn't the size the directory says.`);
  }
  if (crc32(bytes) !== entry.crc) {
    return fail("crc_mismatch", `${quote(entry.name)} fails its CRC-32.`);
  }
  return { ok: true, bytes };
}
