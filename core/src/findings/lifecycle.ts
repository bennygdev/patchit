import { type Lane, type LaneState, lane as laneSchema } from "../api/common.ts";
import { sortCodePoints } from "./fingerprint.ts";
import { createMatchIndex } from "./match.ts";
import type { ReportedFinding, StoredFinding } from "./schema.ts";
import { secretSeverity } from "./severity.ts";
import { compareTimes, timeOf } from "./time.ts";

export type LaneStates = Partial<Record<Lane, LaneState>>;
export type ScanStamp = { scanId: string; seenAt: string };

type SecretFinding = Extract<ReportedFinding, { kind: "secret" }>;

const LANE_ORDER: readonly Lane[] = laneSchema.options;

const union = <T>(first: readonly T[], second: readonly T[]): T[] => [
  ...new Set([...first, ...second]),
];

// The working-tree copy of a secret wins; among history copies, the newest commit
function preferred(
  a: ReportedFinding,
  b: ReportedFinding,
  commitDates: ReadonlyMap<string, string>,
): ReportedFinding {
  if (a.kind !== "secret" || b.kind !== "secret") return a;
  const aTree = a.lanes.includes("betterleaks");
  const bTree = b.lanes.includes("betterleaks");
  if (aTree !== bTree) return aTree ? a : b;
  const newest = (f: SecretFinding): number =>
    f.secret.commits.reduce(
      (best, c) => Math.max(best, timeOf(commitDates.get(c) ?? "") || Number.NEGATIVE_INFINITY),
      Number.NEGATIVE_INFINITY,
    );
  return newest(b) > newest(a) ? b : a;
}

function combine(
  a: ReportedFinding,
  b: ReportedFinding,
  commitDates: ReadonlyMap<string, string>,
): ReportedFinding {
  const base = preferred(a, b, commitDates);
  const lanes = LANE_ORDER.filter((l) => a.lanes.includes(l) || b.lanes.includes(l));
  const ids = union(base.ids, a === base ? b.ids : a.ids);
  const suppressedInCode = base.suppressedInCode ?? a.suppressedInCode ?? b.suppressedInCode;
  const shared = { lanes, ids, suppressedInCode };
  if (base.kind === "package" && a.kind === "package" && b.kind === "package") {
    const fixedVersions = union(a.package.fixedVersions, b.package.fixedVersions);
    const malicious = a.package.malicious || b.package.malicious;
    return { ...base, ...shared, package: { ...base.package, fixedVersions, malicious } };
  }
  if (base.kind === "secret" && a.kind === "secret" && b.kind === "secret") {
    const commits = union(a.secret.commits, b.secret.commits);
    // DESIGN.md §3.4: untracked now but committed before ranks as a secret in history
    const severity =
      base.secret.tracked === "untracked" && commits.length > 0
        ? secretSeverity("history")
        : base.severity;
    return { ...base, ...shared, severity, secret: { ...base.secret, commits } };
  }
  return { ...base, ...shared };
}

// DESIGN.md §3.1: one fingerprint is one finding, whichever lanes and commits reported it
export function mergeReported(
  reported: readonly ReportedFinding[],
  commitDates: ReadonlyMap<string, string> = new Map(),
): ReportedFinding[] {
  const merged = new Map<string, ReportedFinding>();
  for (const f of reported) {
    const seen = merged.get(f.fingerprint);
    merged.set(f.fingerprint, seen === undefined ? f : combine(seen, f, commitDates));
  }
  return [...merged.values()];
}

// Observed, or carried while still open, in that scan (DESIGN.md §3.7)
export function presentIn(f: StoredFinding): boolean {
  return f.observed || (f.notChecked && f.lifecycle !== "not_observed");
}

export type LifecycleInput = {
  scan: ScanStamp;
  reported: readonly ReportedFinding[];
  // The repository's previous finished scan, or null for its first
  previous: readonly StoredFinding[] | null;
  lanes: LaneStates;
  commitDates?: ReadonlyMap<string, string>;
};

// DESIGN.md §3.7: scan-time lifecycle; a lane that didn't finish never drops a finding
export function applyLifecycle(input: LifecycleInput): StoredFinding[] {
  const { scan } = input;
  const previous = input.previous ?? [];
  const index = createMatchIndex(previous);
  const matched = new Set<StoredFinding>();
  const out: StoredFinding[] = [];
  for (const f of mergeReported(input.reported, input.commitDates)) {
    const matches = index.matches(f);
    for (const m of matches) matched.add(m);
    const earliest = matches.reduce<StoredFinding | null>(
      (best, m) => (best === null || compareTimes(m.firstSeenAt, best.firstSeenAt) < 0 ? m : best),
      null,
    );
    const older = matches.flatMap((m) => [m.fingerprint, ...m.previousFingerprints]);
    out.push({
      ...f,
      previousFingerprints: sortCodePoints(new Set(older)).filter((fp) => fp !== f.fingerprint),
      observed: true,
      notChecked: false,
      lifecycle: matches.length === 0 ? "new" : matches.some(presentIn) ? "persisting" : "reopened",
      firstSeenAt: earliest?.firstSeenAt ?? scan.seenAt,
      firstSeenScanId: earliest?.firstSeenScanId ?? scan.scanId,
      lastSeenAt: scan.seenAt,
      lastSeenScanId: scan.scanId,
    });
  }
  for (const p of previous) {
    if (matched.has(p)) continue;
    const finished = p.lanes.every((l) => input.lanes[l] === "done");
    out.push(
      finished
        ? { ...p, observed: false, notChecked: false, lifecycle: "not_observed" }
        : { ...p, observed: false, notChecked: true },
    );
  }
  return out;
}
