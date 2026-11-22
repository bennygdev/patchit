import type { FindingView, UnitView } from "@patchit/core/api/findings";
import { type BatchPromptResponse, MAX_BATCH_UNITS } from "@patchit/core/api/prompts";

// DESIGN.md §9.10, word for word, beside every prompt
export const PROMPT_CAVEAT =
  "Review the change and run your tests. Check that any new dependency name is exactly right: AI agents can suggest packages that don't exist, or look-alikes.";

type Part = BatchPromptResponse["parts"][number];

export const unitFileName = (unitId: string) => `patchit-fix-${unitId}.md`;

export function partFileName(part: Part, count: number): string {
  return count === 1
    ? "patchit-fix-prompts.md"
    : `patchit-fix-prompts-${part.index + 1}-of-${count}.md`;
}

const units = (n: number) => `${n} ${n === 1 ? "unit" : "units"}`;

export function partTitle(part: Part, count: number): string {
  return count === 1
    ? `One prompt for ${units(part.unitIds.length)}`
    : `Part ${part.index + 1} of ${count}: ${units(part.unitIds.length)}`;
}

export type CopyAllPlan =
  | { kind: "copy"; text: string; unitCount: number }
  | { kind: "parts"; count: number }
  | { kind: "none" };

// "Copy all prompts" (DESIGN.md §9.9): one part is copied at once, several are shown instead
export function copyAllPlan(answer: BatchPromptResponse): CopyAllPlan {
  const [first, ...rest] = answer.parts;
  if (first === undefined) return { kind: "none" };
  if (rest.length > 0) return { kind: "parts", count: answer.parts.length };
  return { kind: "copy", text: first.markdown, unitCount: answer.unitCount };
}

// One prompt per unit of fix
export const copiedText = (unitCount: number) =>
  unitCount === 1 ? "Copied 1 prompt" : `Copied ${unitCount} prompts`;

// Open units in rank order, less those whose findings are all marked done and awaiting a scan
export function copyAllUnits(
  units: readonly Pick<UnitView, "unitId" | "rank" | "fingerprints">[],
  findings: readonly Pick<FindingView, "fingerprint" | "done">[],
): CopyAllUnits {
  const waiting = new Set(
    findings.filter((f) => f.done?.state === "waiting").map((f) => f.fingerprint),
  );
  const open = units.filter((u) => u.rank !== null).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  const taken = open.filter((u) => u.fingerprints.some((fp) => !waiting.has(fp)));
  return {
    unitIds: taken.slice(0, MAX_BATCH_UNITS).map((u) => u.unitId),
    skipped: open.length - taken.length,
    overCap: Math.max(0, taken.length - MAX_BATCH_UNITS),
  };
}

export type CopyAllUnits = { unitIds: string[]; skipped: number; overCap: number };

// The line under "Copy all prompts": what it leaves out, and why; null when it takes everything
export function copyAllNote({ skipped, overCap }: CopyAllUnits): string | null {
  const parts: string[] = [];
  if (skipped > 0) parts.push(`${units(skipped)} marked done and waiting for the next scan`);
  if (overCap > 0) {
    const limit = MAX_BATCH_UNITS.toLocaleString("en-GB");
    parts.push(`${units(overCap)} past the ${limit}-unit limit: copy them after fixing these`);
  }
  if (parts.length === 0) return null;
  return `Copy all prompts leaves out ${parts.join(", and ")}.`;
}
