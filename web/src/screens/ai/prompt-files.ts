import type { BatchPromptResponse } from "@patchit/core/api/prompts";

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
