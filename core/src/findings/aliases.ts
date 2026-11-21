import { packageIds, sortCodePoints } from "./fingerprint.ts";

// One OSV-Scanner group: its record IDs, and the aliases those records list
export type AliasGroup = { recordIds: readonly string[]; aliases: readonly string[] };

export type MergedGroup = { primaryId: string; ids: string[]; recordIds: string[] };

// DESIGN.md §3.3: groups on one package version in one file that share any ID are one finding
export function mergeAliasGroups(groups: readonly AliasGroup[]): MergedGroup[] {
  const parent = groups.map((_, index) => index);
  const root = (index: number): number => {
    let at = index;
    while (parent[at] !== at) at = parent[at] ?? at;
    return at;
  };
  const owner = new Map<string, number>();
  groups.forEach((group, index) => {
    for (const id of [...group.recordIds, ...group.aliases]) {
      const seen = owner.get(id);
      if (seen === undefined) owner.set(id, index);
      else parent[root(index)] = root(seen);
    }
  });
  const merged = new Map<number, { records: Set<string>; aliases: Set<string> }>();
  groups.forEach((group, index) => {
    const key = root(index);
    const into = merged.get(key) ?? { records: new Set<string>(), aliases: new Set<string>() };
    for (const id of group.recordIds) into.records.add(id);
    for (const id of group.aliases) into.aliases.add(id);
    merged.set(key, into);
  });
  const result: MergedGroup[] = [];
  for (const { records, aliases } of merged.values()) {
    const named = packageIds([...records], [...aliases]);
    if (named !== null) result.push({ ...named, recordIds: sortCodePoints(records) });
  }
  return result.sort((a, b) =>
    a.primaryId < b.primaryId ? -1 : a.primaryId > b.primaryId ? 1 : 0,
  );
}
