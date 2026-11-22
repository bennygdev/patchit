import { bareVersion, capitalise, percent, percentile, score } from "../findings/format.ts";
import { fixAvailable, type ThreatAvailability } from "../findings/tier.ts";
import { attribute, blockLine } from "./clean.ts";
import type { PromptFinding } from "./inputs.ts";

export const IDS_PER_FINDING = 10;

const GIT_WORDS = {
  tracked: "tracked",
  history: "only in history",
  untracked: "not tracked",
  unknown: "unknown whether tracked",
} as const;

function idsText(ids: readonly string[]): string {
  const shown = ids.slice(0, IDS_PER_FINDING).map(blockLine).join(", ");
  const more = ids.length - IDS_PER_FINDING;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

function severityText(f: PromptFinding["finding"]): string {
  const label = capitalise(f.severity.label);
  return f.severity.score === null
    ? `Severity ${label}.`
    : `Severity ${label} (${score(f.severity.score)}).`;
}

function threatText(p: PromptFinding, available: ThreatAvailability): [string, string] {
  const kev = p.threat.kev;
  const kevText = !available.kev
    ? "not available"
    : kev === null
      ? "no"
      : `yes, added ${kev.dateAdded}`;
  const epss = p.threat.epss;
  const epssText =
    epss === null
      ? "not available"
      : `${percent(epss.probability)} (${percentile(epss.percentile)})`;
  return [`KEV: ${kevText}.`, `EPSS: ${epssText}.`];
}

function whereText(f: PromptFinding["finding"]): string {
  const line = f.location.line === null ? "" : ` line ${f.location.line}`;
  const scanner = `${blockLine(f.scanner.name)} ${blockLine(bareVersion(f.scanner.version))}`;
  const found = `Found by ${scanner} in ${blockLine(f.location.path)}${line}.`;
  if (f.secret === null) return found;
  const commits = f.secret.commits.length;
  const inHistory = commits > 0 ? ` (${commits} commit${commits === 1 ? "" : "s"})` : "";
  return `${found} Git: ${GIT_WORDS[f.secret.tracked]}${inHistory}.`;
}

// DESIGN.md §9.2: one numbered entry per finding, every field cleaned and escaped
export function findingEntry(n: number, p: PromptFinding, available: ThreatAvailability): string {
  const f = p.finding;
  const title = blockLine(f.title).replace(/\.+$/, "");
  const [kev, epss] = threatText(p, available);
  return [
    `${n}. ${idsText(f.ids)}: ${title}. ${severityText(f)} ${kev}`,
    `   ${epss} Fix: ${fixAvailable(f) ? "yes" : "no"}.`,
    `   ${whereText(f)}`,
  ].join("\n");
}

export function findingsBlock(
  unitKey: string,
  listed: readonly PromptFinding[],
  total: number,
  available: ThreatAvailability,
): string {
  const entries = listed.map((p, i) => findingEntry(i + 1, p, available));
  const hidden = total - listed.length;
  if (hidden > 0) {
    entries.push(
      `${hidden} more finding${hidden === 1 ? " is" : "s are"} in this unit, not listed to keep this prompt short.`,
    );
  }
  return `<findings unit="${attribute(unitKey)}">\n${entries.join("\n")}\n</findings>`;
}
