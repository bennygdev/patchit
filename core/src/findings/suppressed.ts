import type { Lane } from "../api/common.ts";

export const BETTERLEAKS_MARKERS = ["gitleaks:allow", "betterleaks:allow"] as const;
// The longest span read for a zizmor comment, so a huge endLine can't ask for the whole file
export const MAX_SPAN_LINES = 500;

const ZIZMOR_IGNORE = /#\s*zizmor:\s*ignore\[([^\]]*)\]/g;

export type SuppressionTarget = {
  kind: "package" | "secret" | "workflow";
  lanes: readonly Lane[];
  location: { path: string; line: number | null; endLine: number | null };
  ruleId: string | null;
};

export type Suppression = { marker: string; path: string; line: number };

export type LineReader = (line: number) => string | null;

// DESIGN.md §3.10: the lines the caller reads from the scan root for this finding
export function linesToCheck(f: SuppressionTarget): number[] {
  const start = f.location.line;
  if (start === null) return [];
  if (f.kind === "secret") return f.lanes.includes("betterleaks") ? [start] : [];
  if (f.kind !== "workflow") return [];
  const end = Math.max(start, Math.min(f.location.endLine ?? start, start + MAX_SPAN_LINES - 1));
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

function zizmorRules(text: string): string[] {
  return [...text.matchAll(ZIZMOR_IGNORE)].flatMap((m) =>
    (m[1] ?? "").split(",").map((rule) => rule.trim()),
  );
}

// DESIGN.md §3.10: keeps the marker, path and line, never the line's text
export function suppressionFor(f: SuppressionTarget, read: LineReader): Suppression | null {
  const path = f.location.path;
  for (const line of linesToCheck(f)) {
    const text = read(line);
    if (text === null) continue;
    if (f.kind === "secret") {
      const marker = BETTERLEAKS_MARKERS.find((m) => text.includes(m));
      if (marker !== undefined) return { marker, path, line };
    } else if (f.ruleId !== null && zizmorRules(text).includes(f.ruleId)) {
      return { marker: `zizmor: ignore[${f.ruleId}]`, path, line };
    }
  }
  return null;
}
