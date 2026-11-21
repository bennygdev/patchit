import { cleanLines } from "../prompts/clean.ts";
import { isSecretFile } from "../prompts/excerpts.ts";
import type { PromptFinding, SecretLine, StoredExcerpt } from "../prompts/inputs.ts";
import { safeValue } from "../prompts/values.ts";

// DESIGN.md §10.3 (defaults)
export const PAYLOAD_CONTEXT_LINES = 20;
export const PAYLOAD_EXCERPT_MAX_LINES = 200;
export const PAYLOAD_LINE_MAX_CHARS = 400;
const CUT_MARK = "…[cut]";

export type PayloadExcerpt = { path: string; startLine: number; endLine: number; text: string };
export type ExcerptPick = { excerpts: PayloadExcerpt[]; notes: string[] };

const STORED_ERRORS: Readonly<Record<string, string>> = {
  redaction_failed: "redaction failed during the scan, so patchit stored none",
  unreadable: "patchit couldn't read the file during the scan",
};

type Range = Extract<StoredExcerpt, { ranges: unknown }>["ranges"][number];

function linesOf(ranges: readonly Range[]): Map<number, string> {
  const lines = new Map<number, string>();
  for (const range of ranges) {
    cleanLines(range.text.split("\n")).forEach((text, i) => {
      const n = range.startLine + i;
      if (n <= range.endLine && !lines.has(n)) lines.set(n, text);
    });
  }
  return lines;
}

// DESIGN.md §10.4 step 3, again: every secret's own lines replaced whole, whatever was stored
function redactSecrets(lines: Map<number, string>, path: string, secrets: readonly SecretLine[]) {
  for (const s of secrets) {
    if (s.path !== path || s.line === null) continue;
    const end = Math.max(s.line, s.endLine ?? s.line);
    const marker = `[REDACTED:${safeValue("rule", s.ruleId) ?? "secret"}]`;
    for (const n of lines.keys()) if (n >= s.line && n <= end) lines.set(n, marker);
  }
}

// Each finding's own lines first, then outwards, until the unit's line cap
function pick(available: ReadonlySet<number>, findings: readonly PromptFinding[]): number[] {
  const picked = new Set<number>();
  const add = (n: number): void => {
    if (available.has(n) && picked.size < PAYLOAD_EXCERPT_MAX_LINES) picked.add(n);
  };
  for (const { finding: f } of findings) {
    if (f.location.line === null) continue;
    const start = f.location.line;
    const end = Math.max(start, f.location.endLine ?? start);
    for (let n = start; n <= end; n++) add(n);
    for (let d = 1; d <= PAYLOAD_CONTEXT_LINES; d++) {
      add(end + d);
      add(start - d);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

function clipLine(text: string): string {
  const chars = [...text];
  if (chars.length <= PAYLOAD_LINE_MAX_CHARS) return text;
  return `${chars.slice(0, PAYLOAD_LINE_MAX_CHARS - CUT_MARK.length).join("")}${CUT_MARK}`;
}

function runs(numbers: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of numbers) {
    const last = out.at(-1);
    if (last !== undefined && last[1] === n - 1) last[1] = n;
    else out.push([n, n]);
  }
  return out;
}

// DESIGN.md §10.3: each finding's stored ±20 lines, by fingerprint; the repo is never read
export function pickExcerpts(
  path: string,
  stored: readonly StoredExcerpt[],
  findings: readonly PromptFinding[],
  secrets: readonly SecretLine[],
): ExcerptPick {
  if (isSecretFile(path)) {
    return {
      excerpts: [],
      notes: ["No excerpt of this file: patchit never sends files that commonly hold secrets."],
    };
  }
  const ranges = stored.flatMap((s) => ("ranges" in s ? s.ranges : []));
  const errors = [...new Set(stored.flatMap((s) => ("error" in s ? [s.error] : [])))];
  const notes = errors.map((error) => {
    const why = STORED_ERRORS[error] ?? "patchit couldn't store a safe excerpt of it";
    return ranges.length === 0
      ? `No excerpt of this file: ${why}.`
      : `Some of this file's excerpts are missing: ${why}.`;
  });
  if (ranges.length === 0) return { excerpts: [], notes };
  const lines = linesOf(ranges);
  redactSecrets(lines, path, secrets);
  const picked = pick(new Set(lines.keys()), findings);
  const excerpts = runs(picked).map(([startLine, endLine]) => {
    const text: string[] = [];
    for (let n = startLine; n <= endLine; n++) text.push(clipLine(lines.get(n) ?? ""));
    return { path, startLine, endLine, text: text.join("\n") };
  });
  if (picked.length >= PAYLOAD_EXCERPT_MAX_LINES) {
    notes.push(`Excerpts were cut to ${PAYLOAD_EXCERPT_MAX_LINES} lines.`);
  }
  return { excerpts, notes };
}
