import type { Explanation } from "../../../src/api/ai.ts";
import type { RepoSummary } from "../../../src/api/repos.ts";
import type { LaneStatus, ScanDetail } from "../../../src/api/scans.ts";
import type { ExportInput } from "../../../src/export/input.ts";
import { readFindings } from "../../../src/findings/evaluate.ts";
import type { StoredIgnore } from "../../../src/findings/ignores.ts";
import type { StoredFinding } from "../../../src/findings/schema.ts";
import { EMPTY_TRIAGE } from "../../../src/findings/triage.ts";
import { explanationExample, laneExample, repoExample, scanDetailExample } from "../api.ts";
import { lookupOf, notObserved, pkg, secret, stored, workflow } from "../findings/builders.ts";

// A value no export may ever hold, planted where a careless writer might copy it from
export const FAKE_SECRET = "FAKE-SECRET-VALUE-DO-NOT-EXPORT";
export const FAKE_LOCAL_PATH = "/home/someone/FAKE-ABSOLUTE-PATH/project";
export const GENERATED_AT = new Date("2026-11-21T09:30:00Z");
const NOW = new Date("2026-11-21T08:00:00Z");
const IGNORE_ID = "6922167c-1684-4027-a04b-47208197df4d";
const LAPSED_ID = "0f4d1c3e-5b6a-4c7d-8e9f-a0b1c2d3e4f5";

function lane(o: Pick<LaneStatus, "lane" | "scanner" | "version"> & Partial<LaneStatus>): LaneStatus {
  return { ...laneExample, findings: 0, ...o };
}

export const LANES: LaneStatus[] = [
  lane({ lane: "osv", scanner: "osv-scanner", version: "2.7.1" }),
  lane({ lane: "betterleaks", scanner: "betterleaks", version: "1.10.1" }),
  lane({
    lane: "betterleaks-history",
    scanner: "betterleaks",
    version: "1.10.1",
    state: "not_checked",
    startedAt: null,
    finishedAt: null,
  }),
  lane({ lane: "zizmor", scanner: "zizmor", version: "1.32.0" }),
];

export type FixtureOptions = { lineShift?: number; repo?: RepoSummary; extra?: StoredFinding[] };

// The fixture scan: packages, a secret, workflows, an ignored, two suppressed and a fixed finding
export function fixtureFindings(shift = 0) {
  const malicious = stored(pkg({ name: "evil-pkg", recordIds: ["MAL-2026-1001"] }));
  const kev = stored(
    pkg({
      name: "tar",
      version: "6.1.0",
      recordIds: ["GHSA-aaaa-bbbb-0001"],
      aliases: ["CVE-2026-1001"],
      fixedVersions: ["6.2.1"],
      cvss: 8.1,
    }),
    { lifecycle: "new" },
  );
  const spaced = stored(
    pkg({
      name: "lodash",
      version: "4.17.20",
      path: "web app/#1/package-lock.json",
      recordIds: ["GHSA-aaaa-bbbb-0002"],
      aliases: ["CVE-2026-1002"],
      fixedVersions: ["4.17.21"],
      cvss: 5.3,
    }),
  );
  const ignored = stored(pkg({ name: "minimist", recordIds: ["GHSA-aaaa-bbbb-0003"], cvss: 6.5 }));
  const leaked = stored(
    secret({ redactedMatch: `apiKey = "REDACTED" // ${FAKE_SECRET}`, line: 3 + shift }),
  );
  const marked = stored(secret({ path: "test/keys.ts", line: 7 + shift }));
  marked.suppressedInCode = { marker: "gitleaks:allow", path: "test/keys.ts", line: 7 + shift };
  const injection = stored(
    workflow({ route: ["jobs", "build", "steps", "2", "run"], line: 10 + shift, endLine: 12 + shift }),
  );
  const unpinned = stored(
    workflow({
      ruleId: "unpinned-uses",
      severity: "medium",
      path: ".github/workflows/release.yml",
      route: ["jobs", "publish", "steps", "0", "uses"],
      line: 20 + shift,
    }),
  );
  unpinned.suppressedInCode = {
    marker: "zizmor: ignore[unpinned-uses]",
    path: ".github/workflows/release.yml",
    line: 20 + shift,
  };
  const gone = notObserved(pkg({ name: "old-dep", recordIds: ["GHSA-aaaa-bbbb-0004"] }));
  return { malicious, kev, spaced, ignored, leaked, marked, injection, unpinned, gone };
}

function ignoreOf(f: StoredFinding, id = IGNORE_ID): StoredIgnore {
  return {
    id,
    fingerprint: f.fingerprint,
    ids: f.ids,
    reason: "false_positive",
    justification: null,
    comment: "Only used by the test runner.",
    expiry: { kind: "none" },
    createdAt: "2026-11-10T00:00:00Z",
    fromAiSuggestion: false,
    tierAtIgnore: "other",
  };
}

export function fixtureInput(o: FixtureOptions = {}): ExportInput {
  const f = fixtureFindings(o.lineShift ?? 0);
  const read = readFindings({
    findings: [...Object.values(f), ...(o.extra ?? [])],
    previous: null,
    baseline: null,
    triage: { ...EMPTY_TRIAGE, ignores: [ignoreOf(f.ignored), ignoreOf(f.kev, LAPSED_ID)] },
    explanations: new Map(),
    lookup: lookupOf({
      kev: { "CVE-2026-1001": { dateAdded: "2026-11-19", ransomware: false } },
      epss: { "CVE-2026-1001": 0.41, "CVE-2026-1002": 0.02 },
    }),
    now: NOW,
  });
  const scan: ScanDetail = { ...scanDetailExample, lanes: LANES };
  const top = read.units[0];
  const explanations = new Map<string, Explanation>(
    top === undefined ? [] : [[top.unitId, { ...explanationExample, unitId: top.unitId }]],
  );
  return {
    patchitVersion: "0.1.0",
    generatedAt: GENERATED_AT,
    repo: o.repo ?? repoExample,
    scan,
    read,
    explanations,
  };
}

export const localRepo: RepoSummary = {
  ...repoExample,
  kind: "local",
  label: "My Project (été)",
  github: null,
  local: { path: FAKE_LOCAL_PATH },
};
