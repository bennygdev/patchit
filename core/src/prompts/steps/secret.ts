import type { TrackedStatus } from "../../findings/schema.ts";
import { code } from "../values.ts";

export type NumberedSecret = {
  n: number;
  ruleId: string;
  line: number | null;
  tracked: TrackedStatus;
};

// DESIGN.md §9.6 and §9.8: rotate first, then remove; the value itself never appears
export function secretSteps(path: string, secrets: readonly NumberedSecret[]): string[] {
  if (secrets.length === 0) return [];
  const file = code("path", path, "this file");
  const which = secrets
    .map((s) => {
      const rule = code("rule", s.ruleId, "a Betterleaks rule");
      return `finding ${s.n} (${rule}${s.line === null ? "" : `, line ${s.line}`})`;
    })
    .join("; ");
  const onlyHistory = secrets.every((s) => s.tracked === "history");
  const steps = [
    `Tell the user to rotate (revoke and replace) each secret in <findings> at its provider first: ${which}. Don't try to do it yourself.`,
    `Remove each secret value from ${file}${onlyHistory ? " if it's still there" : ""}, and read it from an environment variable or the project's secret store instead. Don't put a new secret in the file.`,
  ];
  if (secrets.some((s) => s.tracked !== "untracked")) {
    steps.push(
      "If it's tracked or in history: removing it doesn't undo the exposure. Tell the user they can purge it with `git filter-repo` after rotating, and that rewriting history affects everyone with a clone. Don't run it yourself.",
    );
  }
  return steps;
}
