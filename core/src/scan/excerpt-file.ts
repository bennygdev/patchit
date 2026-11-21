import { clip } from "../findings/format.ts";
import type { ReportedFinding } from "../findings/schema.ts";
import { cleanLines } from "../prompts/clean.ts";
import { type LineMark, redactLines } from "../scanners/betterleaks/redact.ts";
import { clipText } from "../scanners/osv/advisories.ts";
import type { Window } from "./excerpts.ts";
import { maskLine } from "./mask.ts";
import type { StoredExcerpt } from "./result.ts";

// DESIGN.md §10.4: Betterleaks sees far more of a long line than is stored, so a secret cut
// short at the read limit never reaches the stored part
export const REDACT_LINE_CHARS = 4000;
export const EXCERPT_LINE_CHARS = 800;

export type ExcerptFile = {
  readonly path: string;
  readonly windows: readonly Window[];
  readonly lines: Map<number, string>;
  readonly runs: readonly (readonly [number, number])[];
  failed: boolean;
};

export function runsOf(numbers: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last !== undefined && last[1] === n - 1) last[1] = n;
    else if (last === undefined || last[1] < n) out.push([n, n]);
  }
  return out;
}

const textOf = (lines: ReadonlyMap<number, string>, [a, b]: readonly [number, number]) => {
  const texts: string[] = [];
  for (let n = a; n <= b; n++) texts.push(lines.get(n) ?? "");
  return texts;
};

// DESIGN.md §10.4 step 1: cleaned line by line, so line N stays line N
export function prepareFile(
  path: string,
  windows: readonly Window[],
  read: ReadonlyMap<number, string>,
): ExcerptFile {
  const runs = runsOf([...read.keys()]);
  const lines = new Map<number, string>();
  for (const run of runs) {
    cleanLines(textOf(read, run)).forEach((text, i) => {
      lines.set(run[0] + i, clipText(text, REDACT_LINE_CHARS));
    });
  }
  return { path, windows, lines, runs, failed: false };
}

// §10.4 step 3: every secret finding's own lines in this file, whatever Betterleaks found
function redactOwnLines(
  file: ExcerptFile,
  secrets: readonly Pick<ReportedFinding, "location" | "secret">[],
): boolean {
  const marks: LineMark[] = secrets.flatMap((f) => {
    const { path, line, endLine } = f.location;
    if (f.secret === null || path !== file.path || line === null) return [];
    return [{ startLine: line, endLine: Math.max(line, endLine ?? line), ruleId: f.secret.ruleId }];
  });
  for (const run of file.runs) {
    const [a, b] = run;
    const inRun = marks
      .filter((m) => m.startLine <= b && m.endLine >= a)
      .map((m) => ({
        ruleId: m.ruleId,
        startLine: Math.max(m.startLine, a) - a + 1,
        endLine: Math.min(m.endLine, b) - a + 1,
      }));
    if (inRun.length === 0) continue;
    const redacted = redactLines(textOf(file.lines, run).join("\n"), inRun);
    if (redacted === null) return false;
    redacted.split("\n").forEach((text, i) => {
      file.lines.set(a + i, text);
    });
  }
  return true;
}

export function finishFile(
  file: ExcerptFile,
  secrets: readonly Pick<ReportedFinding, "location" | "secret">[],
): Map<string, StoredExcerpt> {
  const stored = new Map<string, StoredExcerpt>();
  if (!file.failed && !redactOwnLines(file, secrets)) file.failed = true;
  if (file.failed) {
    for (const w of file.windows) stored.set(w.fingerprint, { error: "redaction_failed" });
    return stored;
  }
  for (const [n, text] of file.lines) file.lines.set(n, clip(maskLine(text), EXCERPT_LINE_CHARS));
  for (const w of file.windows) {
    const present = [...file.lines.keys()].filter((n) => n >= w.start && n <= w.end);
    const ranges = runsOf(present).map((run) => ({
      startLine: run[0],
      endLine: run[1],
      text: textOf(file.lines, run).join("\n"),
    }));
    stored.set(w.fingerprint, ranges.length === 0 ? { error: "unreadable" } : { ranges });
  }
  return stored;
}
