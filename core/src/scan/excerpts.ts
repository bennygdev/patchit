import type { ReportedFinding } from "../findings/schema.ts";
import { EXCERPT_CONTEXT_LINES, isSecretFile } from "../prompts/excerpts.ts";
import type { Redaction } from "../scanners/betterleaks/redact.ts";
import { type ExcerptFile, finishFile, prepareFile } from "./excerpt-file.ts";
import { redactBatches } from "./excerpt-redact.ts";
import { readFileLines } from "./read-lines.ts";
import type { StoredExcerpt } from "./result.ts";

export const EXCERPT_SPAN_MAX = 60;
// DESIGN.md §10.4: Betterleaks reads this far past each window (default), so a private key
// that crosses the window's edge is whole when it's checked; only the window is stored
export const REDACT_CONTEXT_LINES = 100;

type Located = Pick<ReportedFinding, "fingerprint" | "kind" | "lanes" | "location" | "secret">;

export type ExcerptDeps = {
  scanRoot: string;
  redact: (text: string) => Promise<Redaction>;
  signal?: AbortSignal;
};

export type ExcerptsOutcome =
  | { ok: true; excerpts: Record<string, StoredExcerpt>; failedFiles: number }
  | { ok: false; error: "cancelled" };

export type Window = { fingerprint: string; start: number; end: number };

// Excerpts come from the scan root, so a secret seen only in history has none (DESIGN.md §8)
function windowOf(f: Located): Window | null {
  const { line, endLine, path } = f.location;
  if (line === null || f.kind === "package" || isSecretFile(path)) return null;
  if (!f.lanes.some((lane) => lane === "betterleaks" || lane === "zizmor")) return null;
  const last = Math.min(Math.max(line, endLine ?? line), line + EXCERPT_SPAN_MAX - 1);
  return {
    fingerprint: f.fingerprint,
    start: Math.max(1, line - EXCERPT_CONTEXT_LINES),
    end: last + EXCERPT_CONTEXT_LINES,
  };
}

// DESIGN.md §8, §10.4: ±20 lines around each finding, cleaned and redacted, by fingerprint
export async function computeExcerpts(
  observed: readonly Located[],
  secrets: readonly Pick<ReportedFinding, "location" | "secret">[],
  deps: ExcerptDeps,
): Promise<ExcerptsOutcome> {
  const windows = new Map<string, Window[]>();
  for (const f of observed) {
    const window = windowOf(f);
    if (window === null) continue;
    windows.set(f.location.path, [...(windows.get(f.location.path) ?? []), window]);
  }
  const files: ExcerptFile[] = [];
  for (const [path, list] of windows) {
    const lines = new Set<number>();
    for (const w of list) {
      const from = Math.max(1, w.start - REDACT_CONTEXT_LINES);
      for (let n = from; n <= w.end + REDACT_CONTEXT_LINES; n++) lines.add(n);
    }
    const read = await readFileLines(deps.scanRoot, path, lines);
    if (deps.signal?.aborted) return { ok: false, error: "cancelled" };
    files.push(prepareFile(path, list, read));
  }
  const redacted = await redactBatches(files, deps.redact, deps.signal);
  if (!redacted) return { ok: false, error: "cancelled" };
  const excerpts = new Map<string, StoredExcerpt>();
  let failedFiles = 0;
  for (const file of files) {
    const stored = finishFile(file, secrets);
    if (file.failed) failedFiles++;
    for (const [fingerprint, excerpt] of stored) excerpts.set(fingerprint, excerpt);
  }
  return { ok: true, excerpts: Object.fromEntries(excerpts), failedFiles };
}
