import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { pkg, stored, workflow } from "../../test/fixtures/findings/builders.ts";
import {
  fakeScanners,
  localRequest,
  osvDone,
  scanDeps,
  type Workspace,
  workspace,
  zizmorDone,
} from "../../test/fixtures/scan/fakes.ts";
import { fakeFetch } from "../net/test-fakes.ts";
import type { AdvisoryRanges } from "../scanners/osv/versions.ts";
import { runScan } from "./run-scan.ts";
import { targetAdvisories } from "./targets.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";

let ws: Workspace;
afterEach(async () => {
  await ws?.remove();
});

const lodash = pkg({ name: "lodash", version: "4.17.20", recordIds: ["GHSA-1"] });
const ranges: Record<string, AdvisoryRanges[]> = {
  [lodash.fingerprint]: [
    {
      id: "GHSA-1",
      ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.21" }] }],
    },
  ],
};

describe("targets", () => {
  test("OSV-Scanner's ranges become the records the fix target reads", () => {
    const other = pkg({ name: "lodash", version: "4.17.20", path: "web/package-lock.json" });
    const map = targetAdvisories([stored(lodash), stored(other)], ranges);
    assert.deepEqual(map.get("GHSA-1"), {
      id: "GHSA-1",
      affected: [
        {
          package: { ecosystem: "npm", name: "lodash" },
          ranges: [{ type: "SEMVER", events: [{ introduced: "0" }, { fixed: "4.17.21" }] }],
        },
      ],
    });
    assert.equal(targetAdvisories([stored(lodash)], {}).size, 0);
  });

  test("an upgrade checked against OSV, and an action pin read from the scan root", async () => {
    ws = await workspace({
      ".github/workflows/ci.yml": [
        "jobs:",
        "  build:",
        "    steps:",
        "      - name: checkout",
        "        uses: actions/checkout@v4",
      ].join("\n"),
    });
    const pin = workflow({ ruleId: "unpinned-uses", line: 4, endLine: 5 });
    const osv = fakeFetch(() => new Response(JSON.stringify({}), { status: 200 }));
    const gh = fakeFetch((request) => {
      assert.match(
        request.url,
        /^https:\/\/api\.github\.com\/repos\/actions\/checkout\/commits\/v4$/,
      );
      return new Response(SHA, { status: 200 });
    });
    const { scanners } = fakeScanners({
      osv: { ...osvDone([lodash]), ranges },
      zizmor: zizmorDone([pin]),
    });
    const { deps } = scanDeps(ws, scanners, { osvFetch: osv.fetch, githubFetch: gh.fetch });
    const { scan } = await runScan(localRequest(ws), deps);
    assert.deepEqual(scan.targets["package:npm:lodash@4.17.20"], [
      {
        kind: "upgrade",
        ecosystem: "npm",
        name: "lodash",
        from: "4.17.20",
        to: "4.17.21",
        major: false,
        malCheck: "passed",
        stillAffectedBy: [],
        fixedVersions: ["4.17.21"],
        note: null,
      },
    ]);
    assert.deepEqual(scan.targets["file:.github/workflows/ci.yml"], [
      { kind: "pin", action: "actions/checkout", ref: "v4", sha: SHA },
    ]);
    assert.equal(osv.calls.length, 1);
  });

  test("offline mode makes no lookups at all", async () => {
    ws = await workspace({});
    const { scanners } = fakeScanners({ osv: { ...osvDone([lodash]), ranges } });
    const { deps } = scanDeps(ws, scanners);
    const request = localRequest(ws, {
      osv: { mode: "offline", lastDownloadAt: "2026-11-21T07:00:00Z" },
    });
    const { scan } = await runScan(request, deps);
    const [upgrade] = scan.targets["package:npm:lodash@4.17.20"] ?? [];
    assert.ok(upgrade?.kind === "upgrade" && upgrade.malCheck === "skipped_offline");
    assert.deepEqual(scan.data.osv, { mode: "offline", databaseAt: "2026-11-21T07:00:00Z" });
  });
});
