import type { ReportedFinding } from "../findings/schema.ts";
import type { ZizmorLane } from "../scanners/zizmor/read.ts";
import { zizmorLinesToCheck, zizmorSuppression } from "../scanners/zizmor/suppressed.ts";
import type { LaneOutcome } from "./lane-status.ts";
import { readFileLines } from "./read-lines.ts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export type ZizmorOutcome = { outcome: LaneOutcome; notes: string[] };

// DESIGN.md §3.10, §5.7: suppressed-in-code marks from the needed lines only, and what didn't parse
export async function zizmorOutcome(lane: ZizmorLane, scanRoot: string): Promise<ZizmorOutcome> {
  switch (lane.state) {
    case "cancelled":
      return { outcome: lane, notes: [] };
    case "failed":
      return {
        outcome: {
          state: "failed",
          message: lane.message,
          action: lane.action,
          partial: false,
          findings: [],
        },
        notes: [],
      };
    case "not_checked":
      return {
        outcome: { state: "not_checked", reason: lane.reason, notParsed: lane.notParsed.paths },
        notes: unnamedNote(lane.notParsed.unnamed),
      };
    case "done":
      break;
  }
  const byPath = new Map<string, Set<number>>();
  for (const hit of lane.hits) {
    const lines = byPath.get(hit.finding.location.path) ?? new Set<number>();
    for (const n of zizmorLinesToCheck(hit)) lines.add(n);
    byPath.set(hit.finding.location.path, lines);
  }
  const texts = new Map<string, Map<number, string>>();
  for (const [path, lines] of byPath) texts.set(path, await readFileLines(scanRoot, path, lines));
  const findings: ReportedFinding[] = lane.hits.map((hit) => {
    const text = texts.get(hit.finding.location.path);
    const suppressedInCode = zizmorSuppression(hit, (n) => text?.get(n) ?? null);
    return { ...hit.finding, suppressedInCode };
  });
  const notes = [...unnamedNote(lane.notParsed.unnamed)];
  if (lane.dropped > 0) {
    notes.push(
      `Left out ${plural(lane.dropped, "zizmor result", "zizmor results")}: the path was outside the scan folder or couldn't be stored.`,
    );
  }
  const partial = lane.notParsed.paths.length > 0 || lane.notParsed.unnamed > 0;
  return {
    outcome: { state: "done", findings, partial, notParsed: lane.notParsed.paths },
    notes,
  };
}

function unnamedNote(unnamed: number): string[] {
  if (unnamed === 0) return [];
  return [
    `zizmor couldn't parse ${plural(unnamed, "workflow file", "workflow files")} it didn't name, so they weren't checked.`,
  ];
}
