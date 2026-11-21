import { TITLE_MAX } from "../api/findings.ts";
import { sha256Hex } from "./fingerprint.ts";
import { clip } from "./format.ts";

export type UnitKind = "package" | "file";

export type UnitFields = {
  fingerprint: string;
  kind: "package" | "secret" | "workflow";
  location: { path: string };
  package: { ecosystem: string; name: string; version: string; malicious: boolean } | null;
};

export type Unit = {
  unitId: string;
  key: string;
  kind: UnitKind;
  title: string;
  rank: number | null;
  fingerprints: string[];
};

// DESIGN.md §3.12: one package version everywhere it's used, or one file
export function unitKeyOf(f: UnitFields): string {
  if (f.kind === "package" && f.package !== null) {
    return `package:${f.package.ecosystem}:${f.package.name}@${f.package.version}`;
  }
  return `file:${f.location.path}`;
}

// DESIGN.md §3.12: the first 16 hex characters of the key's SHA-256
export function unitIdOf(key: string): string {
  return sha256Hex(key).slice(0, 16);
}

function titleOf(members: readonly UnitFields[], key: string): string {
  const pkg = members.find((m) => m.package !== null)?.package ?? null;
  if (pkg === null) return clip(`Fix ${key.slice("file:".length)}`, TITLE_MAX);
  if (members.some((m) => m.package?.malicious === true)) {
    return clip(`Remove ${pkg.name} (malicious)`, TITLE_MAX);
  }
  return clip(`Upgrade ${pkg.name} ${pkg.version} in ${pkg.ecosystem}`, TITLE_MAX);
}

export type RankedMember = UnitFields & { rank: number };

// DESIGN.md §3.12: units hold open findings only; a unit ranks by its best finding
export function buildUnits(open: readonly RankedMember[]): Unit[] {
  const groups = new Map<string, RankedMember[]>();
  for (const f of open) {
    const key = unitKeyOf(f);
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const units: Unit[] = [];
  for (const [key, members] of groups) {
    const sorted = [...members].sort((a, b) => a.rank - b.rank);
    units.push({
      unitId: unitIdOf(key),
      key,
      kind: key.startsWith("package:") ? "package" : "file",
      title: titleOf(sorted, key),
      rank: sorted[0]?.rank ?? null,
      fingerprints: sorted.map((m) => m.fingerprint),
    });
  }
  return units.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
}

// The unit a finding outside the Open tab belongs to: no open members means no rank
export function emptyUnit(f: UnitFields): Unit {
  const key = unitKeyOf(f);
  return {
    unitId: unitIdOf(key),
    key,
    kind: key.startsWith("package:") ? "package" : "file",
    title: titleOf([f], key),
    rank: null,
    fingerprints: [],
  };
}
