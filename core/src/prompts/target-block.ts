import type { Target } from "../api/findings.ts";
import { maliciousId } from "../findings/tier.ts";
import { blockLine } from "./clean.ts";
import type { PromptFinding } from "./inputs.ts";
import { keptOutOfGit, secretStatesOf } from "./steps/secret.ts";
import { NOTE_NO_ONE_VERSION, NOTE_NONE_CLEAN, NOTE_OVER_CAP } from "./targets.ts";
import { code, nameKind } from "./values.ts";

export const IDS_LISTED = 20;
export const VERSIONS_LISTED = 20;

type Upgrade = Extract<Target, { kind: "upgrade" }>;

function idList(ids: readonly string[]): string {
  const shown = ids.slice(0, IDS_LISTED).map(blockLine).join(", ");
  return ids.length > IDS_LISTED ? `${shown} and ${ids.length - IDS_LISTED} more` : shown;
}

export function versionList(versions: readonly string[]): string {
  const shown = versions.slice(0, VERSIONS_LISTED).map((v) => code("version", v, ""));
  const printed = shown.filter((v) => v !== "");
  const skipped = versions.length - printed.length;
  if (printed.length === 0) return "none patchit can print";
  return skipped > 0 ? `${printed.join(", ")} and ${skipped} more` : printed.join(", ");
}

function malCheckLine(t: Upgrade): string {
  if (t.malCheck === "passed")
    return "Checked against OSV's malicious-package records: none for this version.";
  if (t.malCheck === "skipped_offline")
    return "Not checked against malicious-package records (offline).";
  if (t.note === NOTE_OVER_CAP)
    return `Not checked against malicious-package records: ${NOTE_OVER_CAP}.`;
  return "Not checked against malicious-package records: the lookup failed.";
}

// DESIGN.md §9.5: each advisory's fixed versions, only those the target still names (no MAL-)
function perAdvisory(findings: readonly PromptFinding[], named: ReadonlySet<string>): string[] {
  return findings.flatMap(({ finding: f }) =>
    f.package === null
      ? []
      : [
          `- ${idList(f.ids.slice(0, 3))}: ${versionList(f.package.fixedVersions.filter((v) => named.has(v)))}`,
        ],
  );
}

const UNORDERED_CHECK: Readonly<Record<Upgrade["malCheck"], string>> = {
  passed:
    "patchit checked these versions against OSV's malicious-package records, and left out any that have one.",
  skipped_offline: "These versions weren't checked against malicious-package records (offline).",
  failed:
    "patchit couldn't check every one of these against malicious-package records, so check the one you pick with the user.",
};

function upgradeLines(t: Upgrade, findings: readonly PromptFinding[]): string[] {
  const name = code(nameKind(t.ecosystem), t.name, "this package");
  if (t.to !== null) {
    const from = code("version", t.from, "its current version");
    const to = code("version", t.to, "a version patchit won't print");
    const lines = [
      `Upgrade ${name} from ${from} to ${to}.${t.major ? " Major upgrade: may break." : ""}`,
    ];
    if (t.stillAffectedBy.length > 0)
      lines.push(`Still affected by: ${idList(t.stillAffectedBy)}.`);
    lines.push(malCheckLine(t));
    return lines;
  }
  if (t.note === NOTE_NO_ONE_VERSION) {
    return [
      `patchit couldn't work out one version of ${name}. Each advisory's fixed versions:`,
      ...perAdvisory(findings, new Set(t.fixedVersions)),
      UNORDERED_CHECK[t.malCheck],
    ];
  }
  if (t.note === NOTE_NONE_CLEAN) {
    return [
      `No fixed version of ${name} is free of malicious-package records, so patchit names no target.`,
    ];
  }
  const lines = [`No fixed version of ${name} is known, so patchit names no target.`];
  if (t.stillAffectedBy.length > 0) lines.push(`Affected by: ${idList(t.stillAffectedBy)}.`);
  return lines;
}

function pinLine(t: Extract<Target, { kind: "pin" }>): string {
  const action = code("action", t.action, "");
  const ref = code("tag", t.ref, "");
  if (action === "" || ref === "")
    return "An action patchit won't print: pin it to a full commit SHA by hand.";
  const pinned = `${t.action}@${t.ref}`;
  if (t.sha === null || code("sha", t.sha, "") === "") {
    return `\`${pinned}\`: patchit couldn't look up its commit SHA. The steps say how to find it.`;
  }
  return `\`${pinned}\`: pin to \`${t.action}@${t.sha} # ${t.ref}\`.`;
}

function fileLine(t: Target, keep: boolean): string | null {
  switch (t.kind) {
    case "rotate": {
      const rule = code("rule", t.ruleId, "a Betterleaks rule");
      return keep
        ? `Keep out of git: the secret found by ${rule}. Rotate it only if it was ever committed or shared.`
        : `Rotate, then remove: the secret found by ${rule}.`;
    }
    case "pin":
      return pinLine(t);
    case "manual":
      return blockLine(t.note);
    default:
      return null;
  }
}

export type TargetContext = { kind: "package" | "file"; findings: readonly PromptFinding[] };

export function targetBlock(targets: readonly Target[], ctx: TargetContext): string | null {
  const lines: string[] = [];
  if (ctx.kind === "package") {
    const pkg = ctx.findings.find((p) => p.finding.package !== null)?.finding.package ?? null;
    const malicious =
      ctx.findings.map((p) => maliciousId(p.finding)).find((id) => id !== null) ?? null;
    const anyMalicious = ctx.findings.some((p) => p.finding.package?.malicious === true);
    const upgrade = targets.find((t): t is Upgrade => t.kind === "upgrade");
    if (pkg !== null && (malicious !== null || anyMalicious)) {
      const name = code(nameKind(pkg.ecosystem), pkg.name, "this package");
      const record = malicious === null ? "" : ` (${code("id", malicious, blockLine(malicious))})`;
      lines.push(
        `Remove ${name}: OSV lists it as malicious${record}. Don't replace it with another package.`,
      );
    } else if (upgrade !== undefined) lines.push(...upgradeLines(upgrade, ctx.findings));
    else lines.push("patchit has no target for this package.");
  } else {
    const path = ctx.findings[0]?.finding.location.path ?? "";
    const keep = keptOutOfGit(path, secretStatesOf(ctx.findings));
    for (const t of targets) {
      const line = fileLine(t, keep);
      if (line !== null) lines.push(line);
    }
  }
  return lines.length === 0 ? null : `<target>\n${lines.join("\n")}\n</target>`;
}
