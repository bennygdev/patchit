import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { Parser, ReadEntry } from "tar";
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
  // node-tar would decompress a second gzip layer itself, past the cap
  if (tar[0] === 0x1f && tar[1] === 0x8b) {
    return fail("bad_archive", "The archive is compressed twice.");
  }
  return readEntries(tar, entry);
}

// Every entry is classified; only the pinned one is let through the filter and read
function classify(entry: ReadEntry, wanted: string): Failure | "skip" | "pinned" | "not_file" {
  // node-tar turns backslashes into slashes on Windows, so the raw header name is checked too
  const raw = entry.header.path ?? "";
  const shown = raw.includes("\\") ? raw : entry.path;
  const name = checkEntryName(shown);
  if (!name.ok) {
    return fail("unsafe_entry", `Archive refused: entry ${quote(shown)} ${name.reason}.`);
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

function readEntries(tar: Buffer, wanted: string): Promise<Extracted> {
  return new Promise((resolve) => {
    const classified = new WeakSet<ReadEntry>();
    const chunks: Buffer[] = [];
    let refusal: Failure | null = null;
    let pinned: ReadEntry | null = null;
    let settled = false;
    const refuse = (failure: Failure): false => {
      refusal ??= failure;
      return false;
    };
    const settle = (result: Extracted) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const filter = (_path: string, entry: unknown): boolean => {
      if (!(entry instanceof ReadEntry)) {
        return refuse(fail("bad_archive", "Unexpected tar entry."));
      }
      classified.add(entry);
      const verdict = classify(entry, wanted);
      if (typeof verdict === "object") return refuse(verdict);
      if (verdict === "skip") return false;
      if (pinned !== null) {
        return refuse(fail("entry_duplicate", `${quote(wanted)} appears twice.`));
      }
      pinned = entry;
      if (verdict === "not_file") {
        return refuse(fail("entry_not_file", `${quote(wanted)} isn't a file.`));
      }
      return true;
    };

    const parser = new Parser({
      strict: true,
      zstd: false,
      filter,
      onReadEntry: (entry) => entry.on("data", (chunk: Buffer) => chunks.push(chunk)),
    });
    // Entries node-tar skips before the filter (unknown types, oversized headers) refuse it too
    parser.on("ignoredEntry", (entry: ReadEntry) => {
      if (!classified.has(entry)) {
        refuse(fail("unsafe_entry", "Archive refused: unsupported entry."));
      }
    });
    parser.on("error", () => settle(fail("bad_archive", "The archive's tar data is corrupt.")));
    parser.on("end", () => settle(finish()));
    parser.end(tar);

    function finish(): Extracted {
      if (refusal !== null) return refusal;
      if (pinned === null) return fail("entry_missing", `The archive has no ${quote(wanted)}.`);
      const bytes = Buffer.concat(chunks);
      if (bytes.length !== pinned.size) {
        return fail("bad_archive", "The archive's entry is cut short.");
      }
      return { ok: true, bytes };
    }
  });
}
