import { sortCodePoints } from "../../findings/fingerprint.ts";
import { type InputList, listZizmorInputs } from "./inputs.ts";
import type { CollectMode, StderrFacts } from "./stderr.ts";

// DESIGN.md §5.7: inputs zizmor skipped. `unnamed` counts the ones patchit couldn't name.
export type NotParsed = { paths: string[]; unnamed: number };

export type ListInputs = (scanRoot: string, mode: CollectMode) => Promise<InputList>;

// Syntax errors aren't named: unread inputs name them only when they match the count exactly
export async function resolveNotParsed(
  facts: StderrFacts,
  scanRoot: string,
  list: ListInputs = listZizmorInputs,
): Promise<NotParsed> {
  const named = sortCodePoints(new Set(facts.invalid));
  if (facts.unnamed === 0) return { paths: named, unnamed: 0 };

  const inputs = await list(scanRoot, facts.mode ?? "generic").catch(() => null);
  if (inputs === null || !inputs.complete) return { paths: named, unnamed: facts.unnamed };
  const known = new Set([...facts.completed, ...named]);
  const unknown = inputs.paths.filter((path) => !known.has(path));
  if (unknown.length !== facts.unnamed) return { paths: named, unnamed: facts.unnamed };
  return { paths: sortCodePoints([...named, ...unknown]), unnamed: 0 };
}

export function hasNotParsed(notParsed: NotParsed): boolean {
  return notParsed.paths.length > 0 || notParsed.unnamed > 0;
}
