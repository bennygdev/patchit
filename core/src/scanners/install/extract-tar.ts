import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { type EntryData, Parser } from "tar/core";
import { checkEntryName } from "./entry-name.ts";
import { type Extracted, type Failure, fail, isTooLarge, quote, tooLarge } from "./failure.ts";

const gunzipAsync = promisify(gunzip);

const REGULAR = new Set(["File", "OldFile", "ContiguousFile"]);
const DIRECTORY = new Set(["Directory", "GNUDumpDir"]);
const LINK_OR_DEVICE = new Set(["SymbolicLink", "Link", "CharacterDevice", "BlockDevice", "FIFO"]);

// DESIGN.md §4.4: the cap covers the whole decompressed tar stream, not just the pinned entry
export async function extractTarGzEntry(
  archive: Buffer,
  entry: string,
  cap: number,
): Promise<Extracted> {
  if (archive[0] !== 0x1f || archive[1] !== 0x8b) {
    return fail("bad_archive", "The archive isn't gzip.");
  }
  let tar: Buffer;
  try {
    tar = await gunzipAsync(archive, { maxOutputLength: cap });
  } catch (error) {
    if (isTooLarge(error)) return tooLarge(cap);
    return fail("bad_archive", "The archive's gzip data is corrupt.");
  }
  return readEntries(tar, entry);
}

// Every entry is classified; only the pinned one is read
function classify(entry: EntryData, wanted: string): Failure | "skip" | "pinned" | "not_file" {
  const name = checkEntryName(entry.path);
  if (!name.ok) {
    return fail("unsafe_entry", `Archive refused: entry ${quote(entry.path)} ${name.reason}.`);
  }
  if (LINK_OR_DEVICE.has(entry.type)) {
    return fail("unsafe_entry", `Archive refused: ${quote(entry.path)} is a link or device.`);
  }
  if (!REGULAR.has(entry.type) && !DIRECTORY.has(entry.type)) {
    return fail("unsafe_entry", `Archive refused: ${quote(entry.path)} has type ${entry.type}.`);
  }
  if (name.canonical !== wanted) return "skip";
  return REGULAR.has(entry.type) ? "pinned" : "not_file";
}

function readEntries(tar: Buffer, wanted: string): Extracted {
  // node-tar only parses; strict: any damage throws
  const parser = new Parser({ strict: true });
  parser.push(tar);
  parser.end();
  const chunks: Uint8Array[] = [];
  let found = false;
  let reading = false;
  try {
    for (let event = parser.next(); event !== undefined; event = parser.next()) {
      if (event.type === "body" && reading) chunks.push(event.data);
      if (event.type === "entryEnd") reading = false;
      if (event.type !== "entry") continue;
      const verdict = classify(event.entry, wanted);
      if (typeof verdict === "object") return verdict;
      if (verdict === "skip") continue;
      if (found) return fail("entry_duplicate", `${quote(wanted)} appears twice.`);
      if (verdict === "not_file") return fail("entry_not_file", `${quote(wanted)} isn't a file.`);
      found = true;
      reading = true;
    }
  } catch {
    return fail("bad_archive", "The archive's tar data is corrupt.");
  }
  if (!found) return fail("entry_missing", `The archive has no ${quote(wanted)}.`);
  return { ok: true, bytes: Buffer.concat(chunks) };
}
