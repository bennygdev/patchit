import type { Kind, SeverityLabel } from "@patchit/core/api/common";
import type { FindingView, UnitView } from "@patchit/core/api/findings";

export type Tab = "open" | "ignored" | "suppressed" | "fixed";
export const tabs: Tab[] = ["open", "ignored", "suppressed", "fixed"];

// DESIGN.md §3.13: one tab each, checked in order Fixed, Suppressed in code, Ignored, Open
export function tabOf(f: FindingView): Tab {
  if (f.lifecycle === "not_observed" || f.lifecycle === "resolved") return "fixed";
  if (f.triage === "suppressed") return "suppressed";
  if (f.triage === "ignored") return "ignored";
  return "open";
}

export type Filters = {
  kinds: Kind[];
  severities: SeverityLabel[];
  kevOnly: boolean;
  newOnly: "none" | "last" | "baseline";
  aiSuggested: boolean;
};

export const noFilters: Filters = {
  kinds: [],
  severities: [],
  kevOnly: false,
  newOnly: "none",
  aiSuggested: false,
};

export function activeFilterCount(f: Filters): number {
  return (
    f.kinds.length +
    f.severities.length +
    (f.kevOnly ? 1 : 0) +
    (f.newOnly === "none" ? 0 : 1) +
    (f.aiSuggested ? 1 : 0)
  );
}

export function matches(f: FindingView, filters: Filters): boolean {
  if (filters.kinds.length > 0 && !filters.kinds.includes(f.kind)) return false;
  if (filters.severities.length > 0 && !filters.severities.includes(f.severity.label)) return false;
  if (filters.kevOnly && f.kev === null) return false;
  if (filters.newOnly === "last" && !f.newSinceLast) return false;
  if (filters.newOnly === "baseline" && !f.newSinceBaseline) return false;
  if (filters.aiSuggested && f.aiSuggestion === null) return false;
  return true;
}

// Open findings in rank order; the other tabs by when they were last seen
export function inTab(findings: FindingView[], tab: Tab, filters: Filters): FindingView[] {
  const list = findings.filter((f) => tabOf(f) === tab && matches(f, filters));
  if (tab === "open") return list.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  return list.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

export function tabCounts(findings: FindingView[]): Record<Tab, number> {
  const counts = { open: 0, ignored: 0, suppressed: 0, fixed: 0 };
  for (const f of findings) counts[tabOf(f)] += 1;
  return counts;
}

export type Grouping = "ranked" | "package" | "unit";

export type Group = {
  key: string;
  title: string;
  findings: FindingView[];
  unit: UnitView | null;
};

const kindGroupTitle: Record<Kind, string> = {
  package: "Packages",
  secret: "Leaked secrets",
  workflow: "Workflows",
};

// By package: one group per package name; secrets and workflows grouped by file
function packageKey(f: FindingView): { key: string; title: string } {
  if (f.package) {
    const { ecosystem, name } = f.package;
    return { key: `package:${ecosystem}:${name}`, title: `${name} (${ecosystem})` };
  }
  return { key: `file:${f.location.path}`, title: f.location.path };
}

export function group(findings: FindingView[], units: UnitView[], by: Grouping): Group[] {
  if (by === "ranked") return [{ key: "all", title: "", findings, unit: null }];
  const groups = new Map<string, Group>();
  for (const f of findings) {
    const unit = by === "unit" ? (units.find((u) => u.unitId === f.unitId) ?? null) : null;
    const { key, title } =
      by === "unit"
        ? { key: f.unitId, title: unit?.title ?? `${kindGroupTitle[f.kind]}: ${f.location.path}` }
        : packageKey(f);
    const existing = groups.get(key);
    if (existing) existing.findings.push(f);
    else groups.set(key, { key, title, findings: [f], unit });
  }
  return [...groups.values()];
}

// Bulk actions name their scope, as in "12 matching findings" (DESIGN.md §16.11)
export function scopeText(count: number, filtered: boolean): string {
  const noun = count === 1 ? "finding" : "findings";
  if (count === 1) return filtered ? "1 matching finding" : "1 finding";
  return filtered ? `${count} matching ${noun}` : `all ${count} ${noun}`;
}
