import { once } from "node:events";
import type { WriteStream } from "node:fs";
import { Parser } from "tar/parse";
import { ReadEntry } from "tar/read-entry";
import type { EntryTypeName } from "tar/types";
import { type SourceLimits, TARBALL_LIMITS } from "./caps.ts";
import {
  badArchive,
  readFailed,
  type SourceError,
  tooLarge,
  type UnsafeProblem,
  unsafeArchive,
  writeFailed,
} from "./errors.ts";
import { createIntake, type EntryType, type IntakeDecision } from "./intake.ts";
import { checkPath } from "./paths/rules.ts";
import { createScanRoot, type SourceReport, type SourceResult } from "./scan-root.ts";
import { feedTarball, type TarballInput } from "./tarball-feed.ts";
import { makeTempDir, removeTree } from "./temp.ts";
import { createTreeWriter } from "./tree-writer.ts";

export type { TarballInput } from "./tarball-feed.ts";

export type GithubTarballOptions = {
  // The tarball body from GitHub (gzip), as bytes or a stream
  tarball: TarballInput;
  tmpRoot: string;
  limits?: SourceLimits;
};

type Write = Extract<IntakeDecision, { action: "write" }>;
type Unpacked = { ok: true; report: SourceReport } | { ok: false; error: SourceError };

export async function extractGithubTarball(options: GithubTarballOptions): Promise<SourceResult> {
  let root: string;
  try {
    root = await makeTempDir(options.tmpRoot, "patchit-src-");
  } catch (error) {
    return { ok: false, error: writeFailed(error) };
  }
  let kept = false;
  try {
    const unpacked = await unpackInto(root, options.tarball, options.limits ?? TARBALL_LIMITS);
    if (!unpacked.ok) return unpacked;
    kept = true;
    const fields = { kind: "github" as const, path: root, betterleaksPath: root };
    return { ok: true, root: createScanRoot({ ...fields, report: unpacked.report }, [root]) };
  } finally {
    // DESIGN.md §6.7: a failed source leaves nothing behind
    if (!kept) await removeTree(root);
  }
}

function entryType(type: EntryTypeName): EntryType {
  switch (type) {
    case "File":
    case "OldFile":
    case "ContiguousFile":
      return "file";
    case "Directory":
      return "dir";
    case "SymbolicLink":
      return "symlink";
    case "Link":
      return "hardlink";
    default:
      return "device";
  }
}

async function unpackInto(
  root: string,
  input: TarballInput,
  limits: SourceLimits,
): Promise<Unpacked> {
  const intake = createIntake({ limits, skipList: false, refusals: "refuse" });
  const writer = createTreeWriter(root);
  const writes = new WeakMap<ReadEntry, Write>();
  const seen = new WeakSet<ReadEntry>();
  const jobs = new Set<Promise<void>>();
  const streams = new Set<WriteStream>();
  const state: { failure: SourceError | null; top: string | null; ended: boolean } = {
    failure: null,
    top: null,
    ended: false,
  };
  const { promise: stopped, resolve: stop } = Promise.withResolvers<void>();

  // Nothing is written by node-tar itself: it parses, and patchit writes what the rules admit
  const parser = new Parser({
    strict: true,
    brotli: false,
    zstd: false,
    filter: (_path, entry) => entry instanceof ReadEntry && admit(entry),
  });

  const fail = (error: SourceError) => {
    if (state.failure !== null) return;
    state.failure = error;
    stop();
    for (const stream of streams) stream.destroy();
    parser.abort(new Error(error.code));
  };
  const refuse = (problem: UnsafeProblem) => {
    fail(unsafeArchive(problem));
    return null;
  };

  // DESIGN.md §6.1: unsafe names abort, links and devices are skipped and listed
  const decide = (entry: ReadEntry): IntakeDecision | null => {
    const type = entryType(entry.type);
    const raw = entry.header.path ?? "";
    const whole = checkPath(type === "dir" && raw.endsWith("/") ? raw.slice(0, -1) : raw);
    if (whole.kind === "refuse") return refuse(whole.refusal);
    // node-tar reads a name from the header and from pax records; both must agree
    if (entry.path !== raw) return refuse("name_mismatch");
    const [first, ...rest] = whole.segments;
    state.top ??= first ?? null;
    if (first !== state.top || (rest.length === 0 && type !== "dir")) {
      return refuse("outside_top_folder");
    }
    if (rest.length === 0) return null;
    const decision = intake.consider(rest.join("/"), type, entry.size);
    if (decision.action === "refuse") return refuse(decision.refusal);
    if (decision.action === "over_cap") {
      fail(tooLarge(decision.cap, decision.limit));
      return null;
    }
    return decision;
  };

  const admit = (entry: ReadEntry): boolean => {
    seen.add(entry);
    if (state.failure !== null) return false;
    const decision = decide(entry);
    if (decision?.action !== "write") return false;
    writes.set(entry, decision);
    return true;
  };

  const makeDir = async (entry: ReadEntry, write: Write) => {
    entry.resume();
    const outcome = await writer.ensureDir(write.segments);
    if (outcome === "outside") refuse("escapes_root");
    if (outcome === "clash") intake.recordClash(write.path, null);
  };

  const writeFile = async (entry: ReadEntry, write: Write) => {
    const opened = await writer.openFile(write.segments);
    if (opened.kind !== "opened") {
      entry.resume();
      if (opened.kind === "outside") refuse("escapes_root");
      else intake.recordClash(write.path, entry.size);
      return;
    }
    if (state.failure !== null) {
      await opened.handle.close();
      return;
    }
    const out = opened.handle.createWriteStream();
    streams.add(out);
    try {
      await new Promise<void>((resolve, reject) => {
        out.once("error", reject);
        out.once("close", resolve);
        entry.pipe(out);
      });
    } finally {
      streams.delete(out);
    }
  };

  parser.on("entry", (entry: ReadEntry) => {
    const write = writes.get(entry);
    if (write === undefined || state.failure !== null) {
      entry.resume();
      return;
    }
    const job = entryType(entry.type) === "dir" ? makeDir(entry, write) : writeFile(entry, write);
    const tracked = job.catch((error: unknown) => fail(writeFailed(error)));
    jobs.add(tracked);
    void tracked.finally(() => jobs.delete(tracked));
  });
  // Entries node-tar drops before the filter: unknown types, and oversized pax headers
  parser.on("ignoredEntry", (entry: ReadEntry) => {
    if (seen.has(entry) || state.failure !== null) return;
    if (entry.meta) fail(badArchive());
    else decide(entry);
  });
  parser.on("eof", () => {
    state.ended = true;
  });
  // strict: every node-tar warning (bad checksum, truncation, bad header) arrives here
  parser.on("error", () => fail(badArchive()));

  const outcome = await feedTarball(input, {
    parser,
    maxBytes: limits.maxTotalBytes,
    stopped,
    isStopped: () => state.failure !== null,
    sawEnd: () => state.ended,
  });
  if (outcome === "too_large") fail(tooLarge("total_bytes", limits.maxTotalBytes));
  if (outcome === "read_failed") fail(readFailed());
  if (outcome === "bad_archive") fail(badArchive());
  if (outcome === "done") {
    const finished = once(parser, "end").then(
      () => undefined,
      () => undefined,
    );
    parser.end();
    await Promise.race([finished, stopped]);
  }
  while (jobs.size > 0) await Promise.all(jobs);
  return state.failure === null
    ? { ok: true, report: intake.report() }
    : { ok: false, error: state.failure };
}
