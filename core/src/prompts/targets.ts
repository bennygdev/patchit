import type { Target } from "../api/findings.ts";
import { isMajorUpgrade, type SemVer } from "../findings/semver.ts";
import { type UnitFields, unitKeyOf } from "../findings/units.ts";
import { type FileFinding, type FilePlan, fileTargets, pinKey, planFile } from "./file-targets.ts";
import { queryVersion } from "./osv-query.ts";
import { lookupSha, type UsesRef } from "./pins.ts";
import type { OsvTargetAdvisory } from "./ranges.ts";
import {
  movedOn,
  nextCandidate,
  planUpgrade,
  stillAffecting,
  type UpgradePlan,
  withReported,
} from "./upgrade.ts";

// DESIGN.md §9.5 (defaults): lookups and moves per target, packages checked and pins per scan
export const MAX_MAL_LOOKUPS_PER_TARGET = 5;
export const MAX_TARGET_MOVES = 3;
export const MAX_CHECKED_PACKAGES = 100;
export const MAX_PIN_LOOKUPS = 30;
const CONCURRENCY = 4;

export const NOTE_NO_ONE_VERSION = "patchit couldn't work out one version";
export const NOTE_NONE_CLEAN = "no fixed version is free of malicious-package records";
export const NOTE_NO_FIX = "no fixed version is known";
export const NOTE_OVER_CAP = `patchit checks at most ${MAX_CHECKED_PACKAGES} packages a scan against malicious-package records`;

export type TargetFinding = UnitFields &
  FileFinding & {
    ids: readonly string[];
    package: { fixedVersions: readonly string[] } | null;
  };

export type TargetDeps = {
  osvMode: "online" | "offline";
  osvFetch: typeof fetch;
  githubFetch: typeof fetch;
  githubToken: string | null;
  // A line of a file in the scan root, or null; `uses:` values are read from it
  readLine: (path: string, line: number) => string | null;
  signal?: AbortSignal;
};

export type TargetsResult =
  | { ok: true; targets: Record<string, Target[]> }
  | { ok: false; error: "cancelled" };

class Cancelled extends Error {}

async function pool<T, R>(items: readonly T[], run: (item: T, i: number) => Promise<R>) {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < items.length; i = next++) results[i] = await run(items[i] as T, i);
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}

type Pkg = { ecosystem: string; name: string; version: string };
type Upgrade = Extract<Target, { kind: "upgrade" }>;
type Computed = Extract<UpgradePlan, { comparable: true }>;

function upgrade(pkg: Pkg, fields: Partial<Upgrade>): Upgrade {
  return {
    kind: "upgrade",
    ecosystem: pkg.ecosystem,
    name: pkg.name,
    from: pkg.version,
    to: null,
    major: false,
    malCheck: "passed",
    stillAffectedBy: [],
    fixedVersions: [],
    note: null,
    ...fields,
  };
}

const at = (plan: Computed, to: SemVer, extra: readonly string[]): Partial<Upgrade> => ({
  to: to.raw,
  major: isMajorUpgrade(plan.from, to),
  stillAffectedBy: [...new Set([...stillAffecting(plan.ranges, to), ...extra])].sort(),
  fixedVersions: plan.fixedVersions.map((v) => v.raw),
});

// DESIGN.md §9.5: never a version with a MAL- record; try the next fix, up to 5 lookups. A clean
// target that OSV still reports advisories on moves past their ranges, at most 3 times
async function checked(pkg: Pkg, start: Computed, online: boolean, deps: TargetDeps) {
  if (start.first === null) {
    const stillAffectedBy = stillAffecting(start.ranges, start.from);
    const fixedVersions = start.fixedVersions.map((v) => v.raw);
    return upgrade(pkg, { stillAffectedBy, fixedVersions, note: NOTE_NO_FIX });
  }
  if (deps.osvMode === "offline") {
    return upgrade(pkg, { ...at(start, start.first, []), malCheck: "skipped_offline" });
  }
  if (!online) {
    return upgrade(pkg, { ...at(start, start.first, []), malCheck: "failed", note: NOTE_OVER_CAP });
  }
  let plan = start;
  let candidate: SemVer | null = start.first;
  // The last version OSV checked and found free of MAL- records: never traded for an unchecked one
  let clean: Upgrade | null = null;
  let moves = 0;
  for (let n = 0; candidate !== null && n < MAX_MAL_LOOKUPS_PER_TARGET; n++) {
    const verdict = await queryVersion(
      deps.osvFetch,
      { ...pkg, version: candidate.raw },
      deps.signal,
    );
    if (verdict.kind === "cancelled") throw new Cancelled();
    if (verdict.kind === "failed") {
      return clean ?? upgrade(pkg, { ...at(plan, candidate, []), malCheck: "failed" });
    }
    if (verdict.kind === "malicious") {
      candidate = nextCandidate(plan, candidate);
      continue;
    }
    plan = withReported(plan, pkg, verdict.records);
    clean = upgrade(pkg, at(plan, candidate, verdict.ids));
    const next = movedOn(plan, candidate);
    if (next === null || moves >= MAX_TARGET_MOVES) return clean;
    candidate = next;
    moves++;
  }
  const fixedVersions = plan.fixedVersions.map((v) => v.raw);
  return clean ?? upgrade(pkg, { fixedVersions, note: NOTE_NONE_CLEAN });
}

// DESIGN.md §9.5: versions patchit can't order are each checked, up to 5 lookups, before they're
// named; one with a MAL- record is left out, and any left unchecked fails the check
async function checkedUnordered(
  pkg: Pkg,
  versions: readonly string[],
  online: boolean,
  deps: TargetDeps,
): Promise<Upgrade> {
  const base = { fixedVersions: [...versions], note: NOTE_NO_ONE_VERSION };
  if (deps.osvMode === "offline") return upgrade(pkg, { ...base, malCheck: "skipped_offline" });
  if (!online) return upgrade(pkg, { ...base, malCheck: "failed" });
  const kept: string[] = [];
  let unchecked = versions.length > MAX_MAL_LOOKUPS_PER_TARGET;
  for (const version of versions.slice(0, MAX_MAL_LOOKUPS_PER_TARGET)) {
    const verdict = await queryVersion(deps.osvFetch, { ...pkg, version }, deps.signal);
    if (verdict.kind === "cancelled") throw new Cancelled();
    if (verdict.kind === "failed") unchecked = true;
    if (verdict.kind !== "malicious") kept.push(version);
  }
  kept.push(...versions.slice(MAX_MAL_LOOKUPS_PER_TARGET));
  return upgrade(pkg, { ...base, fixedVersions: kept, malCheck: unchecked ? "failed" : "passed" });
}

const isMalicious = (f: TargetFinding): boolean =>
  f.package?.malicious === true || f.ids.some((id) => id.startsWith("MAL-"));

type PackageWork =
  | { done: Target[] }
  | { pkg: Pkg; plan: Computed }
  | { pkg: Pkg; unordered: string[] };

function planPackage(
  members: readonly TargetFinding[],
  advisories: ReadonlyMap<string, OsvTargetAdvisory>,
): PackageWork {
  const pkg = members[0]?.package ?? null;
  if (pkg === null) return { done: [] };
  if (members.some(isMalicious)) {
    return { done: [{ kind: "remove", ecosystem: pkg.ecosystem, name: pkg.name }] };
  }
  const ids = [...new Set(members.flatMap((m) => m.ids))];
  const records = ids.flatMap((id) => advisories.get(id) ?? []);
  const plan = planUpgrade(
    pkg,
    records,
    members.flatMap((m) => m.package?.fixedVersions ?? []),
  );
  return plan.comparable ? { pkg, plan } : { pkg, unordered: plan.fixedVersions };
}

async function packageTargets(work: readonly PackageWork[], deps: TargetDeps): Promise<Target[][]> {
  let checkedSoFar = 0;
  const jobs = work.map((w) =>
    "done" in w ? w : { ...w, online: checkedSoFar++ < MAX_CHECKED_PACKAGES },
  );
  return pool(jobs, async (job) => {
    if ("done" in job) return job.done;
    if ("unordered" in job)
      return [await checkedUnordered(job.pkg, job.unordered, job.online, deps)];
    return [await checked(job.pkg, job.plan, job.online, deps)];
  });
}

async function shas(
  pins: readonly UsesRef[],
  deps: TargetDeps,
): Promise<Map<string, string | null>> {
  const looked = await pool(pins.slice(0, MAX_PIN_LOOKUPS), async (uses) => {
    const found = await lookupSha(deps.githubFetch, deps.githubToken, uses, deps.signal);
    if (found.kind === "cancelled") throw new Cancelled();
    return found.kind === "found" ? found.sha : null;
  });
  return new Map(pins.map((uses, i) => [pinKey(uses), looked[i] ?? null]));
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

// DESIGN.md §8 step 7 and §9.5: every unit's targets, once a scan, while the scan root exists.
// The packages and pins that get lookups depend on key order only, so results are repeatable
export async function computeTargets(
  findings: readonly TargetFinding[],
  advisories: ReadonlyMap<string, OsvTargetAdvisory>,
  deps: TargetDeps,
): Promise<TargetsResult> {
  const groups = new Map<string, TargetFinding[]>();
  for (const f of findings) groups.set(unitKeyOf(f), [...(groups.get(unitKeyOf(f)) ?? []), f]);
  const keys = [...groups.keys()].sort(byText);
  const packageKeys = keys.filter((k) => k.startsWith("package:"));
  const filePlans: [string, FilePlan][] = keys
    .filter((k) => k.startsWith("file:"))
    .map((k) => [k, planFile(groups.get(k) ?? [], deps.readLine)]);
  const pins = [
    ...new Map(filePlans.flatMap(([, p]) => p.pins.map((u) => [pinKey(u), u]))).values(),
  ];
  pins.sort((a, b) => byText(pinKey(a), pinKey(b)));
  try {
    const work = packageKeys.map((k) => planPackage(groups.get(k) ?? [], advisories));
    const [shaMap, packageResults] = await Promise.all([
      shas(pins, deps),
      packageTargets(work, deps),
    ]);
    const entries: [string, Target[]][] = [
      ...packageKeys.map((k, i): [string, Target[]] => [k, packageResults[i] ?? []]),
      ...filePlans.map(([k, plan]): [string, Target[]] => [k, fileTargets(plan, shaMap)]),
    ];
    entries.sort(([a], [b]) => byText(a, b));
    return { ok: true, targets: Object.fromEntries(entries) };
  } catch (error) {
    if (error instanceof Cancelled) return { ok: false, error: "cancelled" };
    throw error;
  }
}
