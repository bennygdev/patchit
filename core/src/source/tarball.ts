import type { FileHandle } from "node:fs/promises";
import { type EntryData, Parser } from "tar/core";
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

function entryType(type: EntryData["type"]): EntryType {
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
  // node-tar only parses, and patchit writes what the rules admit; strict: any damage throws
  const parser = new Parser({ strict: true });
  const state: { failure: SourceError | null; top: string | null; out: FileHandle | null } = {
    failure: null,
    top: null,
    out: null,
  };

  const fail = (error: SourceError) => {
    state.failure ??= error;
    return null;
  };
  const refuse = (problem: UnsafeProblem) => fail(unsafeArchive(problem));

  // DESIGN.md §6.1: unsafe names abort, links and devices are skipped and listed
  const decide = (entry: EntryData): IntakeDecision | null => {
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
    if (decision.action === "over_cap") return fail(tooLarge(decision.cap, decision.limit));
    return decision;
  };

  const begin = async (entry: EntryData) => {
    const decision = decide(entry);
    if (decision?.action !== "write") return;
    if (entryType(entry.type) === "dir") {
      const outcome = await writer.ensureDir(decision.segments);
      if (outcome === "outside") refuse("escapes_root");
      if (outcome === "clash") intake.recordClash(decision.path, null);
      return;
    }
    const opened = await writer.openFile(decision.segments);
    if (opened.kind === "opened") state.out = opened.handle;
    else if (opened.kind === "outside") refuse("escapes_root");
    else intake.recordClash(decision.path, entry.size);
  };

  const closeFile = async () => {
    const out = state.out;
    state.out = null;
    await out?.close();
  };

  const nextEvent = () => {
    try {
      return parser.next();
    } catch {
      fail(badArchive());
    }
  };

  // Each event is finished before the next one, so a slow disk holds back the download
  const readEvents = async () => {
    try {
      for (let event = nextEvent(); event !== undefined; event = nextEvent()) {
        if (event.type === "entry") await begin(event.entry);
        if (event.type === "body") await state.out?.writeFile(event.data);
        if (event.type === "entryEnd") await closeFile();
        if (state.failure !== null) return;
      }
    } catch (error) {
      fail(writeFailed(error));
    }
  };

  // The parser drops what follows the end-of-archive block; the feed still counts it
  const take = async (chunk: Uint8Array) => {
    parser.push(chunk);
    await readEvents();
    return state.failure === null;
  };

  const outcome = await feedTarball(input, { maxBytes: limits.maxTotalBytes, take });
  if (outcome === "too_large") fail(tooLarge("total_bytes", limits.maxTotalBytes));
  if (outcome === "read_failed") fail(readFailed());
  if (outcome === "bad_archive") fail(badArchive());
  if (outcome === "done") {
    parser.end();
    await readEvents();
  }
  await closeFile().catch((error: unknown) => fail(writeFailed(error)));
  return state.failure === null
    ? { ok: true, report: intake.report() }
    : { ok: false, error: state.failure };
}
