import {
  clipLine,
  pickLines,
  redactSecretLines,
  runsOf,
  storedLines,
} from "../prompts/excerpt-lines.ts";
import { isSecretFile } from "../prompts/excerpts.ts";
import type { PromptFinding, SecretLine, StoredExcerpt } from "../prompts/inputs.ts";

// DESIGN.md §10.3 (defaults)
export const PAYLOAD_CONTEXT_LINES = 20;
export const PAYLOAD_EXCERPT_MAX_LINES = 200;
export const PAYLOAD_LINE_MAX_CHARS = 400;

export type PayloadExcerpt = { path: string; startLine: number; endLine: number; text: string };
export type ExcerptPick = { excerpts: PayloadExcerpt[]; notes: string[] };

const STORED_ERRORS: Readonly<Record<string, string>> = {
  redaction_failed: "redaction failed during the scan, so patchit stored none",
  unreadable: "patchit couldn't read the file during the scan",
};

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
  const lines = storedLines(ranges);
  redactSecretLines(lines, path, secrets);
  const picked = pickLines(new Set(lines.keys()), findings, {
    context: PAYLOAD_CONTEXT_LINES,
    max: PAYLOAD_EXCERPT_MAX_LINES,
  });
  const excerpts = runsOf(picked).map(([startLine, endLine]) => {
    const text: string[] = [];
    for (let n = startLine; n <= endLine; n++) {
      text.push(clipLine(lines.get(n) ?? "", PAYLOAD_LINE_MAX_CHARS));
    }
    return { path, startLine, endLine, text: text.join("\n") };
  });
  if (picked.length >= PAYLOAD_EXCERPT_MAX_LINES) {
    notes.push(`Excerpts were cut to ${PAYLOAD_EXCERPT_MAX_LINES} lines.`);
  }
  return { excerpts, notes };
}
