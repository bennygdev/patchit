import {
  type LineReader,
  linesToCheck,
  type Suppression,
  type SuppressionTarget,
  suppressionFor,
} from "../../findings/suppressed.ts";
import type { LineSpan, ZizmorHit } from "./findings.ts";

function targetOf(hit: ZizmorHit, span: LineSpan): SuppressionTarget {
  const { finding } = hit;
  return {
    kind: "workflow",
    lanes: finding.lanes,
    location: { path: finding.location.path, line: span.line, endLine: span.endLine },
    ruleId: finding.workflow.ruleId,
  };
}

// zizmor honours an ignore comment on any of a finding's locations, so every span is checked
export function zizmorLinesToCheck(hit: ZizmorHit): number[] {
  const lines = new Set(hit.spans.flatMap((span) => linesToCheck(targetOf(hit, span))));
  return [...lines].sort((a, b) => a - b);
}

// DESIGN.md §3.10: the marker, path and line of the first matching comment, never its text
export function zizmorSuppression(hit: ZizmorHit, read: LineReader): Suppression | null {
  let first: Suppression | null = null;
  for (const span of hit.spans) {
    const found = suppressionFor(targetOf(hit, span), read);
    if (found !== null && (first === null || found.line < first.line)) first = found;
  }
  return first;
}
