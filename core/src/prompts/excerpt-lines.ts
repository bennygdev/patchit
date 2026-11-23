import { cleanLines } from "./clean.ts";
import type { PromptFinding, SecretLine, StoredExcerpt } from "./inputs.ts";
import { safeValue } from "./values.ts";

const CUT_MARK = "…[cut]";

type Range = Extract<StoredExcerpt, { ranges: unknown }>["ranges"][number];

export function storedLines(ranges: readonly Range[]): Map<number, string> {
  const lines = new Map<number, string>();
  for (const range of ranges) {
    cleanLines(range.text.split("\n")).forEach((text, i) => {
      const n = range.startLine + i;
      if (n <= range.endLine && !lines.has(n)) lines.set(n, text);
    });
  }
  return lines;
}

// DESIGN.md §9.8 and §10.4 step 3, again when read: every secret's own lines replaced whole
export function redactSecretLines(
  lines: Map<number, string>,
  path: string,
  secrets: readonly SecretLine[],
): void {
  for (const s of secrets) {
    if (s.path !== path || s.line === null) continue;
    const start = s.line;
    const end = Math.max(start, s.endLine ?? start);
    const marker = `[REDACTED:${safeValue("rule", s.ruleId) ?? "secret"}]`;
    for (const n of lines.keys()) if (n >= start && n <= end) lines.set(n, marker);
  }
}

// Each finding's own lines first, then outwards, until the line cap
export function pickLines(
  available: ReadonlySet<number>,
  findings: readonly PromptFinding[],
  limits: { context: number; max: number },
): number[] {
  const picked = new Set<number>();
  const add = (n: number): void => {
    if (available.has(n) && picked.size < limits.max) picked.add(n);
  };
  const sorted = [...available].sort((a, b) => a - b);
  for (const { finding: f } of findings) {
    if (f.location.line === null) continue;
    const start = f.location.line;
    const end = Math.max(start, f.location.endLine ?? start);
    for (const n of sorted) if (n >= start && n <= end) add(n);
    for (let d = 1; d <= limits.context; d++) {
      add(end + d);
      add(start - d);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

export function runsOf(numbers: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last !== undefined && last[1] === n - 1) last[1] = n;
    else if (last === undefined || last[1] < n) out.push([n, n]);
  }
  return out;
}

export function clipLine(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  return `${chars.slice(0, max - CUT_MARK.length).join("")}${CUT_MARK}`;
}
