import type { Target } from "../api/findings.ts";
import { parseUses, type UsesLine, type UsesRef } from "./pins.ts";

const USES_LINES = 5;

export type FileFinding = {
  location: { path: string; line: number | null; endLine: number | null };
  secret: { ruleId: string } | null;
  workflow: { ruleId: string } | null;
};

export type ReadLine = (path: string, line: number) => string | null;

export type FilePlan = { rules: string[]; pins: UsesRef[]; manual: Target[] };

export const pinKey = (uses: UsesRef): string => `${uses.action}@${uses.ref}`;

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// zizmor points at the step, so the `uses:` is on its first line or one of the next few
function usesOf(f: FileFinding, readLine: ReadLine): UsesLine {
  const start = f.location.line;
  if (start === null) return { kind: "unreadable" };
  const end = Math.min(f.location.endLine ?? start, start + USES_LINES - 1);
  for (let line = start; line <= Math.max(start, end); line++) {
    const text = readLine(f.location.path, line);
    const parsed = text === null ? null : parseUses(text);
    if (parsed !== null && parsed.kind !== "unreadable") return parsed;
  }
  return { kind: "unreadable" };
}

function manualPin(line: number | null, image: boolean): Target {
  const where = line === null ? "A `uses:` line" : `The \`uses:\` on line ${line}`;
  const note = image
    ? `${where} names a container image: pin it to a digest (\`docker://image@sha256:...\`).`
    : `${where} couldn't be read safely: pin it to a full commit SHA, with the tag as a comment.`;
  return { kind: "manual", note };
}

// DESIGN.md §9.5: secrets are rotated, unpinned actions get a SHA, the rest is said in words
export function planFile(members: readonly FileFinding[], readLine: ReadLine): FilePlan {
  const rules = [...new Set(members.flatMap((m) => (m.secret === null ? [] : [m.secret.ruleId])))];
  const pins = new Map<string, UsesRef>();
  const manual: Target[] = [];
  const unpinned = members
    .filter((m) => m.workflow?.ruleId === "unpinned-uses")
    .sort((a, b) => (a.location.line ?? 0) - (b.location.line ?? 0));
  for (const m of unpinned) {
    const parsed = usesOf(m, readLine);
    if (parsed.kind === "action") pins.set(pinKey(parsed.uses), parsed.uses);
    else manual.push(manualPin(m.location.line, parsed.kind === "image"));
  }
  const sortedPins = [...pins.values()].sort((a, b) => byText(pinKey(a), pinKey(b)));
  return { rules: rules.sort(byText), pins: sortedPins, manual };
}

export function fileTargets(plan: FilePlan, shas: ReadonlyMap<string, string | null>): Target[] {
  return [
    ...plan.rules.map((ruleId) => ({ kind: "rotate" as const, ruleId })),
    ...plan.pins.map((uses) => ({
      kind: "pin" as const,
      action: uses.action,
      ref: uses.ref,
      sha: shas.get(pinKey(uses)) ?? null,
    })),
    ...plan.manual,
  ];
}
