import type { Kind } from "../api/common.ts";
import { fingerprintOf } from "./fingerprint.ts";

export type MatchFields = {
  fingerprint: string;
  previousFingerprints?: readonly string[];
  kind: Kind;
  ids: readonly string[];
  location: { path: string };
  package: { ecosystem: string; name: string; version: string } | null;
};

// An ignore, resolution or dismissal names its finding by fingerprint and IDs (DESIGN.md §12.3)
export type TriageRecord = { fingerprint: string; ids: readonly string[] };

export function sharedIds(a: readonly string[], b: readonly string[]): number {
  const set = new Set(a);
  return new Set(b.filter((id) => set.has(id))).size;
}

function packageKey(f: MatchFields): string | null {
  return f.kind === "package" && f.package !== null
    ? JSON.stringify([f.package.ecosystem, f.package.name, f.package.version, f.location.path])
    : null;
}

function knownFingerprint(f: MatchFields, fingerprint: string): boolean {
  return f.fingerprint === fingerprint || (f.previousFingerprints ?? []).includes(fingerprint);
}

// DESIGN.md §3.3: equal fingerprints, or one package version and path with an ID in common
export function sameFinding(a: MatchFields, b: MatchFields): boolean {
  if (knownFingerprint(a, b.fingerprint) || knownFingerprint(b, a.fingerprint)) return true;
  const key = packageKey(a);
  return key !== null && key === packageKey(b) && sharedIds(a.ids, b.ids) > 0;
}

// A record keeps no package fields, so its fingerprint is rebuilt from ours with its own IDs
export function matchesRecord(f: MatchFields, record: TriageRecord): boolean {
  if (knownFingerprint(f, record.fingerprint)) return true;
  if (f.kind !== "package" || f.package === null || sharedIds(f.ids, record.ids) === 0) {
    return false;
  }
  const pkg = f.package;
  return record.ids.some((primaryId) => {
    const rebuilt = fingerprintOf({ kind: "package", ...pkg, path: f.location.path, primaryId });
    return rebuilt.ok && rebuilt.value === record.fingerprint;
  });
}

export type MatchIndex<T extends MatchFields> = {
  // Every match, best first: same fingerprint, then most IDs in common, then fingerprint order
  matches(f: MatchFields): T[];
  best(f: MatchFields): T | null;
};

export function createMatchIndex<T extends MatchFields>(items: readonly T[]): MatchIndex<T> {
  const byFingerprint = new Map<string, T[]>();
  const byPackage = new Map<string, T[]>();
  const add = (map: Map<string, T[]>, key: string, item: T): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [item]);
    else if (!list.includes(item)) list.push(item);
  };
  for (const item of items) {
    add(byFingerprint, item.fingerprint, item);
    for (const old of item.previousFingerprints ?? []) add(byFingerprint, old, item);
    const key = packageKey(item);
    if (key !== null) add(byPackage, key, item);
  }
  const matches = (f: MatchFields): T[] => {
    const found = new Set<T>();
    for (const fp of [f.fingerprint, ...(f.previousFingerprints ?? [])]) {
      for (const item of byFingerprint.get(fp) ?? []) found.add(item);
    }
    const key = packageKey(f);
    for (const item of key === null ? [] : (byPackage.get(key) ?? [])) {
      if (sharedIds(f.ids, item.ids) > 0) found.add(item);
    }
    return [...found].sort(
      (a, b) =>
        Number(b.fingerprint === f.fingerprint) - Number(a.fingerprint === f.fingerprint) ||
        sharedIds(f.ids, b.ids) - sharedIds(f.ids, a.ids) ||
        (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0),
    );
  };
  return { matches, best: (f) => matches(f)[0] ?? null };
}
