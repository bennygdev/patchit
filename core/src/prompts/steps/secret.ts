import type { TrackedStatus } from "../../findings/schema.ts";
import { isSecretFile } from "../excerpts.ts";
import { code } from "../values.ts";

export type SecretState = { tracked: TrackedStatus; commits: number };

export type NumberedSecret = SecretState & {
  n: number;
  ruleId: string;
  line: number | null;
};

// DESIGN.md §9.6: an untracked secret file with no commits found is where secrets belong
export function keptOutOfGit(path: string, secrets: readonly SecretState[]): boolean {
  return (
    secrets.length > 0 &&
    isSecretFile(path) &&
    secrets.every((s) => s.tracked === "untracked" && s.commits === 0)
  );
}

type HasSecret = {
  finding: { secret: { tracked: TrackedStatus; commits: readonly string[] } | null };
};

export function secretStatesOf(listed: readonly HasSecret[]): SecretState[] {
  return listed.flatMap(({ finding: { secret } }) =>
    secret === null ? [] : [{ tracked: secret.tracked, commits: secret.commits.length }],
  );
}

const inHistory = (s: SecretState): boolean => s.tracked !== "untracked" || s.commits > 0;

function keepSteps(file: string, which: string): string[] {
  return [
    `Don't remove the secrets in ${file} (${which}): git doesn't track the file, and a file like this is where secrets belong. Make sure it's never committed: the check \`git check-ignore -v\` prints the rule that keeps it out of git, and no output means nothing does. Then tell the user, and suggest adding it to \`.gitignore\`.`,
    "Tell the user that a secret here needs rotating only if it was ever committed or shared; a history scan in patchit shows any commit that held it. Don't try to rotate it yourself.",
  ];
}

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
  if (keptOutOfGit(path, secrets)) return keepSteps(file, which);
  const onlyHistory = secrets.every((s) => s.tracked === "history");
  const steps = [
    `Tell the user to rotate (revoke and replace) each secret in <findings> at its provider first: ${which}. Don't try to do it yourself.`,
    `Remove each secret value from ${file}${onlyHistory ? " if it's still there" : ""}, and read it from an environment variable or the project's secret store instead. Don't put a new secret in the file.`,
  ];
  // A file untracked now can still have been committed: its commits came from the history scan
  if (secrets.some(inHistory)) {
    steps.push(
      "If it's tracked or in history: removing it doesn't undo the exposure. Tell the user they can purge it with `git filter-repo` after rotating, and that rewriting history affects everyone with a clone. Don't run it yourself.",
    );
  }
  return steps;
}
