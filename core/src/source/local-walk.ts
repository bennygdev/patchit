import type { Dirent } from "node:fs";
import { constants, type FileHandle, lstat, open, readdir } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { SourceLimits } from "./caps.ts";
import { type SourceError, tooLarge, unsafeArchive } from "./errors.ts";
import { createIntake, createReportBuilder, type EntryType } from "./intake.ts";
import { isSkippedFolderName } from "./paths/skip-list.ts";
import { repoConfigScanner } from "./repo-configs.ts";
import type { SourceReport } from "./scan-root.ts";
import { createTreeWriter, type TreeWriter } from "./tree-writer.ts";

export type WalkStep = "descend" | "next" | "stop";
export type WalkVisitor = (segments: string[], entry: Dirent) => Promise<WalkStep> | WalkStep;

const byName = (a: Dirent, b: Dirent) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Reads only, and never follows a link: a link's Dirent (a Windows junction too) isn't a folder
export async function walkFolder(root: string, visit: WalkVisitor) {
  const pending: string[][] = [[]];
  let unreadable = 0;
  while (pending.length > 0) {
    const segments = pending.pop() ?? [];
    let entries: Dirent[];
    try {
      entries = await readdir(path.join(root, ...segments), { withFileTypes: true });
    } catch (error) {
      if (segments.length === 0) throw error;
      unreadable += 1;
      continue;
    }
    const folders: string[][] = [];
    for (const entry of entries.sort(byName)) {
      const child = [...segments, entry.name];
      const step = await visit(child, entry);
      if (step === "stop") return { stopped: true, unreadable };
      if (step === "descend" && entry.isDirectory()) folders.push(child);
    }
    pending.push(...folders.reverse());
  }
  return { stopped: false, unreadable };
}

function direntType(entry: Dirent): EntryType {
  if (entry.isFile()) return "file";
  if (entry.isDirectory()) return "dir";
  if (entry.isSymbolicLink()) return "symlink";
  return "device";
}

const unreadableNote = (count: number) =>
  `${count} files or folders couldn't be read, so they weren't checked for scanner configs or copied.`;

// DESIGN.md §5.9, §6.3: a folder scanned in place lists its configs and skipped folders only
export async function listLocalFolder(folder: string): Promise<SourceReport> {
  const listing = createReportBuilder();
  const walked = await walkFolder(folder, (segments, entry) => {
    const relative = segments.join("/");
    if (entry.isDirectory()) {
      if (!isSkippedFolderName(entry.name)) return "descend";
      listing.skip(relative, "default_skip");
      return "next";
    }
    const scanner = repoConfigScanner(segments);
    if (scanner !== null) listing.config({ path: relative, scanner });
    return "next";
  });
  if (walked.unreadable > 0) listing.note(unreadableNote(walked.unreadable));
  return listing.report();
}

// O_NOFOLLOW and O_NONBLOCK: a file swapped for a link or a FIFO is neither followed nor waited on
const READ_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

async function copyInto(
  source: string,
  writer: TreeWriter,
  segments: readonly string[],
  size: number,
) {
  let input: FileHandle;
  try {
    input = await open(source, READ_FLAGS);
  } catch {
    return "unreadable" as const;
  }
  try {
    if (!(await input.stat()).isFile()) return "unreadable" as const;
    const opened = await writer.openFile(segments);
    if (opened.kind !== "opened") return opened.kind;
    if (size === 0) {
      await opened.handle.close();
      return "written" as const;
    }
    // DESIGN.md §6.5: only the bytes counted against the caps are copied, even if the file grew
    const read = input.createReadStream({ autoClose: false, start: 0, end: size - 1 });
    await pipeline(read, opened.handle.createWriteStream());
    return "written" as const;
  } finally {
    await input.close();
  }
}

export type Staged = { ok: true; report: SourceReport } | { ok: false; error: SourceError };

// DESIGN.md §5.6: the upload rules (§6.2) minus the root ignore files, for Betterleaks alone
export async function stageLocalFolder(
  folder: string,
  stage: string,
  limits: SourceLimits,
): Promise<Staged> {
  const intake = createIntake({ limits, skipList: true, refusals: "skip" });
  const writer = createTreeWriter(stage);
  const state: { failure: SourceError | null; unreadable: number } = {
    failure: null,
    unreadable: 0,
  };
  const stop = (error: SourceError): WalkStep => {
    state.failure = error;
    return "stop";
  };

  const walked = await walkFolder(folder, async (segments, entry) => {
    const type = direntType(entry);
    const source = path.join(folder, ...segments);
    let size = 0;
    if (type === "file") {
      try {
        size = (await lstat(source)).size;
      } catch {
        state.unreadable += 1;
        return "next";
      }
    }
    const decision = intake.consider(segments.join("/"), type, size);
    if (decision.action === "over_cap") return stop(tooLarge(decision.cap, decision.limit));
    if (decision.action !== "write") return "next";
    const outcome =
      type === "dir"
        ? await writer.ensureDir(decision.segments)
        : await copyInto(source, writer, decision.segments, size);
    if (outcome === "outside") return stop(unsafeArchive("escapes_root"));
    if (outcome === "clash") intake.recordClash(decision.path, type === "dir" ? null : size);
    if (outcome === "unreadable") state.unreadable += 1;
    return outcome === "written" && type === "dir" ? "descend" : "next";
  });
  if (state.failure !== null) return { ok: false, error: state.failure };
  const unreadable = walked.unreadable + state.unreadable;
  if (unreadable > 0) intake.note(unreadableNote(unreadable));
  return { ok: true, report: intake.report() };
}
