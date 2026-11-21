import {
  BATCH_PART_MAX_CHARS,
  BATCH_UNITS_PER_PART,
  type BatchPromptResponse,
} from "../api/prompts.ts";
import { BATCH_HEADER, BATCH_SEPARATOR } from "./rules.ts";

export type BuiltPrompt = { unitId: string; rank: number | null; markdown: string };

const byRank = (a: BuiltPrompt, b: BuiltPrompt): number =>
  (a.rank ?? Infinity) - (b.rank ?? Infinity) ||
  (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : 0);

const partText = (prompts: readonly BuiltPrompt[]): string =>
  `${BATCH_HEADER}\n\n${prompts.map((p) => p.markdown).join(BATCH_SEPARATOR)}`;

// DESIGN.md §9.9: units in rank order, at most 20 or 120,000 characters a part
export function buildBatch(prompts: readonly BuiltPrompt[]): BatchPromptResponse {
  const sorted = [...prompts].sort(byRank);
  const groups: BuiltPrompt[][] = [];
  let current: BuiltPrompt[] = [];
  for (const p of sorted) {
    const next = [...current, p];
    const full = next.length > BATCH_UNITS_PER_PART || partText(next).length > BATCH_PART_MAX_CHARS;
    if (full && current.length > 0) {
      groups.push(current);
      current = [p];
    } else current = next;
  }
  if (current.length > 0) groups.push(current);
  return {
    parts: groups.map((g, index) => ({
      index,
      unitIds: g.map((p) => p.unitId),
      markdown: partText(g),
    })),
    unitCount: sorted.length,
  };
}
