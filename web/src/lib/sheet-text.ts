import type { FindingView, UnitView } from "@patchit/core/api/findings";
import { PROMPT_CAVEAT } from "../screens/ai/prompt-files.ts";
import { formatDateTime } from "./format.ts";

export function seenText(firstSeenAt: string, lastSeenAt: string): string {
  const first = formatDateTime(firstSeenAt);
  const last = formatDateTime(lastSeenAt);
  // Two scans in the same minute format alike, so "once" is decided by the timestamps
  return firstSeenAt === lastSeenAt ? `Once, ${last}` : `First ${first}, last ${last}`;
}

export const SECRET_NOTE =
  "Check that the value is gone from the file and that you rotated it at the provider.";
export const WORKFLOW_NOTE = "Review the workflow change before you push it.";

// DESIGN.md §9.10: the note beside one unit's prompt, by what the unit fixes
export function promptNote(
  unit: Pick<UnitView, "kind" | "targets">,
  findingKind: FindingView["kind"],
): string {
  if (unit.kind === "package") return PROMPT_CAVEAT;
  const secret = findingKind === "secret" || unit.targets.some((t) => t.kind === "rotate");
  const workflow = findingKind === "workflow" || unit.targets.some((t) => t.kind === "pin");
  const notes = [secret && SECRET_NOTE, workflow && WORKFLOW_NOTE].filter((n) => n !== false);
  return notes.length > 0 ? notes.join(" ") : "Review the change before you push it.";
}
