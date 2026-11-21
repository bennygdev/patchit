import type { UnitView } from "@patchit/core/api/findings";
import { commits, fp, units } from "./ids.ts";

const explained = (createdAt: string) =>
  ({ state: "current", provider: "anthropic", model: "claude-haiku-5-5", createdAt }) as const;

// Units of fix hold only open findings (DESIGN.md §3.12), in unit rank order
export const checkoutUnits: UnitView[] = [
  {
    unitId: units.malicious.id,
    key: units.malicious.key,
    kind: "package",
    title: "Remove colors-palette-js (malicious)",
    rank: 1,
    fingerprints: [fp.malicious],
    targets: [{ kind: "remove", ecosystem: "npm", name: "colors-palette-js" }],
    explanation: {
      state: "declined",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      createdAt: "2026-11-21T00:01:20Z",
    },
  },
  {
    unitId: units.kev.id,
    key: units.kev.key,
    kind: "package",
    title: "Upgrade tar-stream-lite 2.2.0 in npm",
    rank: 2,
    fingerprints: [fp.kev],
    targets: [
      {
        kind: "upgrade",
        ecosystem: "npm",
        name: "tar-stream-lite",
        from: "2.2.0",
        to: "2.2.4",
        major: false,
        malCheck: "passed",
        stillAffectedBy: [],
        fixedVersions: ["2.2.4"],
        note: null,
      },
    ],
    explanation: explained("2026-11-21T00:01:34Z"),
  },
  {
    unitId: units.awsKey.id,
    key: units.awsKey.key,
    kind: "file",
    title: "Fix scripts/seed-staging.ts",
    rank: 3,
    fingerprints: [fp.awsKey],
    targets: [{ kind: "rotate", ruleId: "aws-access-token" }],
    explanation: explained("2026-11-21T00:01:49Z"),
  },
  {
    unitId: units.fixture.id,
    key: units.fixture.key,
    kind: "file",
    title: "Fix test/fixtures/payment-webhook.json",
    rank: 4,
    fingerprints: [fp.fixtureKey],
    targets: [{ kind: "rotate", ruleId: "generic-api-key" }],
    explanation: explained("2026-11-21T00:02:03Z"),
  },
  {
    unitId: units.yaml.id,
    key: units.yaml.key,
    kind: "package",
    title: "Upgrade yaml-deep-merge 1.4.2 in npm",
    rank: 5,
    fingerprints: [fp.yamlPollution, fp.yamlDos],
    targets: [
      {
        kind: "upgrade",
        ecosystem: "npm",
        name: "yaml-deep-merge",
        from: "1.4.2",
        to: "1.5.0",
        major: false,
        malCheck: "passed",
        stillAffectedBy: [],
        fixedVersions: ["1.4.5", "1.5.0"],
        note: null,
      },
    ],
    explanation: {
      state: "stale",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      createdAt: "2026-11-14T00:02:11Z",
    },
  },
  {
    unitId: units.jwt.id,
    key: units.jwt.key,
    kind: "package",
    title: "Upgrade jwt-lite 0.9.1 in npm",
    rank: 6,
    fingerprints: [fp.jwt],
    targets: [
      {
        kind: "upgrade",
        ecosystem: "npm",
        name: "jwt-lite",
        from: "0.9.1",
        to: "1.0.0",
        major: true,
        malCheck: "passed",
        stillAffectedBy: [],
        fixedVersions: ["1.0.0"],
        note: "Major upgrade: may break. 1.0.0 needs the algorithm named in verify().",
      },
    ],
    explanation: { state: "none", provider: null, model: null, createdAt: null },
  },
  {
    unitId: units.release.id,
    key: units.release.key,
    kind: "file",
    title: "Fix .github/workflows/release.yml",
    rank: 7,
    fingerprints: [fp.injection, fp.artipacked, fp.unpinned],
    targets: [
      { kind: "pin", action: "actions/setup-node", ref: "v4", sha: commits.releasePin },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a GitHub Actions expression
      { kind: "manual", note: "Move each ${{ … }} used in run: into the step's env:" },
    ],
    explanation: {
      state: "failed",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      createdAt: "2026-11-21T00:02:40Z",
    },
  },
];
