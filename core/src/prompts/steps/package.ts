import type { Target } from "../../api/findings.ts";
import type { PromptFinding } from "../inputs.ts";
import { NOTE_NO_ONE_VERSION } from "../targets.ts";
import { code, nameKind } from "../values.ts";
import { lockfileText, upgradeStep } from "./lockfiles.ts";

type Upgrade = Extract<Target, { kind: "upgrade" }>;

export type Lockfile = { path: string; findings: number[] };

// Each lockfile once, with the numbers <findings> gives the findings in it
export function lockfilesOf(listed: readonly PromptFinding[]): Lockfile[] {
  const byPath = new Map<string, number[]>();
  listed.forEach((p, i) => {
    const path = p.finding.location.path;
    byPath.set(path, [...(byPath.get(path) ?? []), i + 1]);
  });
  return [...byPath].map(([path, findings]) => ({ path, findings }));
}

// DESIGN.md §9.6: remove a malicious package; never pick a replacement
function removeSteps(pkg: { ecosystem: string; name: string }, lockfiles: readonly Lockfile[]) {
  const name = code(nameKind(pkg.ecosystem), pkg.name, "this package");
  const files = lockfiles.map((l) => lockfileText(l.path, l.findings)).join(", ");
  const installed =
    pkg.ecosystem === "npm"
      ? code("path", `node_modules/${pkg.name}`, "its folder under `node_modules`")
      : null;
  const example =
    installed === null
      ? "for example it's among the project's installed packages"
      : `for example ${installed} exists`;
  return [
    `Remove ${name} from the manifests and the lockfile (${files}). If another package pulls it in, tell the user which one. Don't pick a replacement.`,
    `If it was installed on this machine (${example}), tell the user to treat the machine as possibly compromised and rotate the credentials it held.`,
  ];
}

export function packageSteps(
  listed: readonly PromptFinding[],
  target: Upgrade | undefined,
  malicious: boolean,
): string[] {
  const pkg = listed.find((p) => p.finding.package !== null)?.finding.package ?? null;
  if (pkg === null) return ["patchit has no package details for this unit. Tell the user."];
  const lockfiles = lockfilesOf(listed);
  if (malicious) return removeSteps(pkg, lockfiles);
  const name = code(nameKind(pkg.ecosystem), pkg.name, "this package");
  if (target === undefined) {
    return [`patchit has no target version for ${name}. Don't change it; tell the user.`];
  }
  const step = (to: string | null) => (l: Lockfile) =>
    upgradeStep({ ecosystem: pkg.ecosystem, name: pkg.name, from: pkg.version, to, ...l });
  if (target.to !== null) return lockfiles.map(step(target.to));
  if (target.note === NOTE_NO_ONE_VERSION) {
    return [
      `Work out the lowest version of ${name} that every advisory in <target> counts as fixed (often the highest of the versions listed there). Tell the user which one you picked and why before you change anything, and use it for \`<version>\` below. If you can't tell, tell the user and stop.`,
      ...lockfiles.map(step(null)),
    ];
  }
  return [
    `patchit found no version of ${name} to upgrade to (see <target>). Don't change it; tell the user.`,
  ];
}
