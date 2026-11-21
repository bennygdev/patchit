import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { type TempCache, tempCache } from "../../test/fixtures/install/temp-cache.ts";
import { IDS } from "../../test/fixtures/scan/fakes.ts";
import { appJs, buildScanRepo, type ScanRepo } from "../../test/fixtures/scan/repo.ts";
import { listTree } from "../../test/fixtures/source/sandbox.ts";
import type { StoredFinding } from "../findings/schema.ts";
import { installScanner } from "../scanners/install/install.ts";
import { loadPins, type Pins, type PlatformName, TOOL_NAMES } from "../scanners/install/pins.ts";
import { currentHost, platformName } from "../scanners/install/platform.ts";
import { findGit, type GitBinary } from "../scanners/run/git.ts";
import { FIXTURES as THREAT_FIXTURES } from "../threat/test-fakes.ts";
import { createThreatData } from "../threat/threat-data.ts";
import { scanResult } from "./result.ts";
import { runScan } from "./run-scan.ts";
import type { PipelineEvent, ScanDeps, ScanRequest } from "./types.ts";

// PATCHIT_INTEGRATION=1 runs all three pinned scanners for real through runScan, OSV online.
// PATCHIT_SCANNER_ASSETS names a folder of verified release assets (osv/, betterleaks/, zizmor/)
const ASSETS = process.env.PATCHIT_SCANNER_ASSETS;
const skip = process.env.PATCHIT_INTEGRATION !== "1" || ASSETS === undefined;
const PIN_SHA = "0123456789abcdef0123456789abcdef01234567";
const SECOND_SCAN = "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f";
const THIRD_SCAN = "d2e3f4a5-b6c7-4d8e-9f0a-1b2c3d4e5f60";

function assetFetch(folder: string): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    const name = url.slice(url.lastIndexOf("/") + 1);
    for (const dir of ["osv", "betterleaks", "zizmor"]) {
      const bytes = await readFile(join(folder, dir, name)).catch(() => null);
      if (bytes !== null) {
        return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
      }
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

// Pin lookups answered locally; the test never asks GitHub
const githubFetch = (async () => new Response(PIN_SHA, { status: 200 })) as typeof fetch;

describe("runScan with the real scanners", { skip }, () => {
  let pins: Pins;
  let platform: PlatformName | null;
  let cache: TempCache;
  let work: string;
  let git: GitBinary;
  let repo: ScanRepo;
  let deps: (events: PipelineEvent[]) => ScanDeps;

  before(async () => {
    assert.ok(ASSETS !== undefined);
    pins = await loadPins();
    platform = platformName(currentHost());
    cache = await tempCache();
    for (const tool of TOOL_NAMES) {
      const installed = await installScanner({
        ...cache,
        fetch: assetFetch(ASSETS),
        pins,
        tool,
        platform,
      });
      assert.ok(installed.ok, installed.ok ? "" : installed.message);
    }
    const found = await findGit();
    assert.ok(found !== null, "git is needed for this test");
    git = found;
    work = await realpath(await mkdtemp(join(tmpdir(), "patchit-scan-it-")));
    for (const dir of ["tmp", "osv-cache", "data/cache/threat", "repo"]) {
      await mkdir(join(work, dir), { recursive: true });
    }
    for (const file of ["kev.json", "epss.csv.gz"]) {
      await copyFile(join(THREAT_FIXTURES, file), join(work, "data/cache/threat", file));
    }
    repo = await buildScanRepo(git, join(work, "repo"), join(work, "tmp"));
    const refused = (async () => {
      throw new Error("threat data comes from the fixtures");
    }) as typeof fetch;
    const threat = createThreatData({
      dataDir: join(work, "data"),
      fetchKev: refused,
      fetchEpss: refused,
      now: Date.now,
    });
    deps = (events) => ({
      pins,
      platform,
      scannersDir: cache.scannersDir,
      osvCacheDir: join(work, "osv-cache"),
      tmpRoot: join(work, "tmp"),
      dataDir: join(work, "data"),
      localRoots: null,
      git,
      threat,
      github: null,
      osvFetch: fetch,
      githubFetch,
      now: Date.now,
      emit: (e) => events.push(e),
    });
  });

  after(async () => {
    await cache?.cleanup();
    if (work !== undefined) await rm(work, { recursive: true, force: true, maxRetries: 5 });
  });

  const request = (extra: Partial<ScanRequest>): ScanRequest => ({
    scanId: IDS.scan,
    repoId: IDS.repo,
    trigger: "user",
    history: false,
    source: { kind: "local", label: "repo", path: repo.root },
    previous: null,
    osv: { mode: "online", lastDownloadAt: null },
    ...extra,
  });

  const at = (findings: readonly StoredFinding[], path: string, rule?: string) =>
    findings.filter(
      (f) => f.location.path === path && (rule === undefined || f.primaryId === rule),
    );

  let first: StoredFinding[] = [];
  let second: StoredFinding[] = [];

  test("first scan: every planted config ignored, excerpts redacted, targets worked out", async () => {
    const events: PipelineEvent[] = [];
    const { scan } = await runScan(request({}), deps(events));
    scanResult.parse(scan);
    assert.equal(scan.status, "done", JSON.stringify(scan.lanes));
    assert.deepEqual(
      scan.lanes.map((l) => [l.lane, l.state]),
      [
        ["osv", "done"],
        ["betterleaks", "done"],
        ["betterleaks-history", "not_checked"],
        ["zizmor", "done"],
      ],
    );
    const lockIds = at(scan.findings, "pnpm/pnpm-lock.yaml").flatMap((f) => f.ids);
    for (const id of ["GHSA-35jh-r3h4-6jhm", "GHSA-29mw-wpgm-hmr9", "GHSA-xvch-5gv4-984h"]) {
      assert.ok(lockIds.includes(id), id);
    }
    const [app] = at(scan.findings, "app.js", "github-pat");
    const [env] = at(scan.findings, ".env", "github-pat");
    assert.ok(app?.kind === "secret" && env?.kind === "secret");
    assert.deepEqual([app.secret.tracked, env.secret.tracked], ["tracked", "untracked"]);
    const workflow = at(scan.findings, ".github/workflows/bad.yml");
    const rules = new Set(workflow.map((f) => f.primaryId));
    for (const rule of ["template-injection", "unpinned-uses", "dangerous-triggers"]) {
      assert.ok(rules.has(rule), rule);
    }
    const suppressed = workflow.filter((f) => f.suppressedInCode !== null);
    assert.deepEqual(
      suppressed.map((f) => f.suppressedInCode?.marker),
      ["zizmor: ignore[unpinned-uses]"],
    );
    assert.ok(scan.findings.every((f) => f.lifecycle === "new" && f.observed));
    assert.deepEqual(scan.repoConfigs.map((c) => `${c.scanner}:${c.path}`).sort(), [
      "betterleaks:.gitleaks.toml",
      "betterleaks:.gitleaksignore",
      "osv-scanner:osv-scanner.toml",
      "zizmor:.github/zizmor.yml",
    ]);
    // Excerpts: redacted, and never of the .env
    const whole = JSON.stringify(scan);
    assert.ok(!whole.includes(repo.tokens.app) && !whole.includes(repo.tokens.env));
    assert.ok(!whole.includes(repo.root) && !whole.includes(repo.root.replaceAll("\\", "/")));
    assert.equal(scan.excerpts[env.fingerprint], undefined);
    const appExcerpt = scan.excerpts[app.fingerprint];
    assert.ok(appExcerpt !== undefined && "ranges" in appExcerpt);
    assert.equal(appExcerpt.ranges[0]?.text.split("\n")[1], "[REDACTED:github-pat]");
    for (const f of workflow) assert.ok(scan.excerpts[f.fingerprint] !== undefined);
    // Targets: an upgrade checked against OSV, a pin, a rotation
    const [upgrade] = scan.targets["package:npm:lodash@4.17.20"] ?? [];
    assert.ok(upgrade?.kind === "upgrade", JSON.stringify(upgrade));
    // OSV decides the version; it must be a 4.x upgrade, checked against malicious-package records
    assert.ok(upgrade.to !== null && /^4\./.test(upgrade.to) && !upgrade.major, String(upgrade.to));
    assert.equal(upgrade.malCheck, "passed");
    assert.ok(
      (scan.targets["file:.github/workflows/bad.yml"] ?? []).some(
        (t) => t.kind === "pin" && t.action === "actions/checkout" && t.sha === PIN_SHA,
      ),
    );
    assert.deepEqual(scan.targets["file:app.js"], [{ kind: "rotate", ruleId: "github-pat" }]);
    assert.deepEqual(await listTree(join(work, "tmp")), []);
    assert.ok(events.some((e) => e.event === "lane.status" && e.data.state === "running"));
    first = scan.findings;
  });

  test("second scan after one file changed: persisting and not observed", async () => {
    assert.ok(first.length > 0, "the first scan must run first");
    await writeFile(join(repo.root, "app.js"), appJs(null));
    const { scan } = await runScan(request({ scanId: SECOND_SCAN, previous: first }), deps([]));
    assert.equal(scan.status, "done");
    const [app] = at(scan.findings, "app.js", "github-pat");
    assert.deepEqual(
      [app?.lifecycle, app?.observed, app?.notChecked],
      ["not_observed", false, false],
    );
    const rest = scan.findings.filter((f) => f.location.path !== "app.js");
    assert.equal(rest.length, first.length - 1);
    assert.ok(rest.every((f) => f.lifecycle === "persisting" && f.observed));
    assert.ok(
      rest.every((f) => f.firstSeenScanId === IDS.scan && f.lastSeenScanId === SECOND_SCAN),
    );
    // History wasn't asked for, so nothing from it was dropped or carried
    assert.equal(
      scan.lanes.find((l) => l.lane === "betterleaks-history")?.reason,
      "history not asked for",
    );
    second = scan.findings;
  });

  test("third scan with history: the removed token is back from its commit, reopened", async () => {
    assert.ok(second.length > 0, "the second scan must run first");
    const { scan } = await runScan(
      request({ scanId: THIRD_SCAN, previous: second, history: true }),
      deps([]),
    );
    assert.equal(scan.lanes.find((l) => l.lane === "betterleaks-history")?.state, "done");
    const [app] = at(scan.findings, "app.js", "github-pat");
    assert.ok(app?.kind === "secret");
    assert.deepEqual(
      [app.lifecycle, app.observed, app.lanes],
      ["reopened", true, ["betterleaks-history"]],
    );
    assert.equal(app.secret.tracked, "history");
    assert.equal(app.secret.commits.length, 1);
    // Seen only in history now, so the working tree's lines aren't excerpted for it
    assert.equal(scan.excerpts[app.fingerprint], undefined);
    assert.ok(!JSON.stringify(scan).includes(repo.tokens.app));
    assert.deepEqual(await listTree(join(work, "tmp")), []);
  });
});
