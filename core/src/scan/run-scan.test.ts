import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { afterEach, describe, test } from "node:test";
import {
  lookupOf,
  notObserved,
  pkg,
  secret,
  stored,
  workflow,
} from "../../test/fixtures/findings/builders.ts";
import {
  done,
  fakeScanners,
  localRequest,
  osvDone,
  scanDeps,
  untilAborted,
  type Workspace,
  workspace,
  zizmorDone,
} from "../../test/fixtures/scan/fakes.ts";
import { listTree } from "../../test/fixtures/source/sandbox.ts";
import { scanEvent } from "../api/events.ts";
import type { StoredFinding } from "../findings/schema.ts";
import { CANCELLED_REASON } from "./lane-status.ts";
import { NOT_ASKED } from "./lanes.ts";
import { scanResult } from "./result.ts";
import { runScan } from "./run-scan.ts";

const lines = (n: number, at: Record<number, string> = {}) =>
  Array.from({ length: n }, (_, i) => at[i + 1] ?? `line ${i + 1}`).join("\n");

const FILES = {
  "src/config.ts": lines(30, { 3: "const apiKey = 'not-a-real-key';" }),
  ".github/workflows/ci.yml": lines(40, { 10: "      run: echo hello" }),
  "package-lock.json": "{}",
  "pkg/osv-scanner.toml": "[[IgnoredVulns]]",
};

let ws: Workspace;
afterEach(async () => {
  await ws?.remove();
});

const byFp = (findings: readonly StoredFinding[], fp: string) =>
  findings.find((f) => f.fingerprint === fp);

const lane = (scan: { lanes: { lane: string }[] }, name: string) => {
  const found = scan.lanes.find((l) => l.lane === name);
  assert.ok(found, `no ${name} lane`);
  return found as (typeof scan.lanes)[number] & Record<string, unknown>;
};

describe("runScan: every lane done", () => {
  test("findings, lifecycle, threat at scan, excerpts, targets and configs", async () => {
    ws = await workspace(FILES);
    const p = pkg({ recordIds: ["GHSA-aaaa-bbbb-cccc"], aliases: ["CVE-2026-1001"] });
    const s = secret();
    const w = workflow();
    const { scanners, calls } = fakeScanners({
      osv: osvDone([p]),
      tree: done([s]),
      zizmor: zizmorDone([w]),
    });
    const lookup = lookupOf({
      kev: { "CVE-2026-1001": { dateAdded: "2026-03-20", ransomware: true } },
      epss: { "CVE-2026-1001": 0.4 },
    });
    const { deps } = scanDeps(ws, scanners, { lookup });
    const { scan, osvDownloadedAt } = await runScan(localRequest(ws), deps);

    assert.equal(scan.status, "done");
    assert.equal(scan.error, null);
    assert.equal(osvDownloadedAt, null);
    assert.deepEqual(scanResult.parse(JSON.parse(JSON.stringify(scan))), scan);
    assert.deepEqual(
      scan.lanes.map((l) => [l.lane, l.state, l.findings]),
      [
        ["osv", "done", 1],
        ["betterleaks", "done", 1],
        ["betterleaks-history", "not_checked", null],
        ["zizmor", "done", 1],
      ],
    );
    assert.equal(lane(scan, "betterleaks-history").reason, NOT_ASKED);
    assert.equal(calls.history.length, 0);
    assert.deepEqual(
      scan.findings.map((f) => [f.kind, f.lifecycle, f.observed, f.notChecked]),
      [
        ["package", "new", true, false],
        ["secret", "new", true, false],
        ["workflow", "new", true, false],
      ],
    );
    assert.deepEqual(byFp(scan.findings, p.fingerprint)?.threatAtScan, {
      kev: { dateAdded: "2026-03-20", ransomware: true },
      epss: { probability: 0.4, percentile: 0.9, scoreDate: "2026-11-20" },
    });
    assert.deepEqual(Object.keys(scan.excerpts).sort(), [s.fingerprint, w.fingerprint].sort());
    const excerpt = scan.excerpts[s.fingerprint];
    assert.ok(excerpt !== undefined && "ranges" in excerpt);
    assert.deepEqual(
      excerpt.ranges.map((r) => [r.startLine, r.endLine]),
      [[1, 23]],
    );
    assert.deepEqual(Object.keys(scan.targets).sort(), [
      "file:.github/workflows/ci.yml",
      "file:src/config.ts",
      "package:npm:left-pad@1.0.0",
    ]);
    assert.deepEqual(scan.targets["file:src/config.ts"], [
      { kind: "rotate", ruleId: "generic-api-key" },
    ]);
    assert.deepEqual(scan.repoConfigs, [{ path: "pkg/osv-scanner.toml", scanner: "osv-scanner" }]);
    assert.equal(scan.source.commit, null);
    assert.equal(calls.osv[0]?.scanRoot, await realpath(ws.project));
    assert.deepEqual(calls.osv[0]?.excludeDirs, [
      "node_modules",
      ".git",
      "target",
      "dist",
      "build",
      "vendor",
      ".venv",
    ]);
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });

  test("titles and display strings are cleaned; suppressed-in-code comments are marked", async () => {
    const rlo = String.fromCodePoint(0x202e);
    const zwsp = String.fromCodePoint(0x200b);
    ws = await workspace({
      ...FILES,
      ".github/workflows/ci.yml": lines(40, {
        10: "      run: echo hello # zizmor: ignore[template-injection]",
      }),
    });
    const w = workflow();
    const s = secret();
    const hostile = {
      ...w,
      title: `Code${rlo} injection${zwsp} <!-- hidden -->here`,
      workflow: w.kind === "workflow" ? { ...w.workflow, annotation: `step${rlo}` } : null,
    } as typeof w;
    const sneaky = {
      ...s,
      secret: s.kind === "secret" ? { ...s.secret, description: `${zwsp}${rlo}` } : null,
    } as typeof s;
    const { scanners } = fakeScanners({ zizmor: zizmorDone([hostile]), tree: done([sneaky]) });
    const { scan } = await runScan(localRequest(ws), scanDeps(ws, scanners).deps);
    const wf = byFp(scan.findings, w.fingerprint);
    assert.equal(wf?.title, "Code injection here");
    assert.ok(wf?.kind === "workflow" && wf.workflow.annotation === "step");
    assert.deepEqual(wf?.suppressedInCode, {
      marker: "zizmor: ignore[template-injection]",
      path: ".github/workflows/ci.yml",
      line: 10,
    });
    const sf = byFp(scan.findings, s.fingerprint);
    assert.ok(sf?.kind === "secret" && sf.secret.description === "generic-api-key");
  });
});

describe("runScan: lanes that fail, are partial, or don't run", () => {
  test("a failed lane carries its earlier findings as not checked, never 0 findings", async () => {
    ws = await workspace(FILES);
    const w = workflow();
    const gone = pkg({ name: "gone" });
    const previous = [stored(w), stored(gone)];
    const { scanners } = fakeScanners({
      zizmor: {
        state: "failed",
        failure: "timed_out",
        message: "zizmor timed out",
        action: "retry",
      },
    });
    const { scan } = await runScan(localRequest(ws, { previous }), scanDeps(ws, scanners).deps);
    const z = lane(scan, "zizmor");
    assert.equal(z.state, "failed");
    assert.equal(z.findings, null);
    assert.deepEqual(z.error, { message: "zizmor timed out", action: "retry" });
    const carried = byFp(scan.findings, w.fingerprint);
    assert.deepEqual(
      [carried?.observed, carried?.notChecked, carried?.lifecycle],
      [false, true, "persisting"],
    );
    // OSV finished, so its missing finding is not observed rather than carried
    const missing = byFp(scan.findings, gone.fingerprint);
    assert.deepEqual(
      [missing?.observed, missing?.notChecked, missing?.lifecycle],
      [false, false, "not_observed"],
    );
  });

  test("nothing left to scan counts as finished: the last lockfile and workflow went", async () => {
    ws = await workspace({ "src/config.ts": lines(5) });
    const p = pkg();
    const w = workflow();
    const unread = pkg({ name: "unread" });
    const { scanners } = fakeScanners({
      osv: { state: "not_checked", reason: "no lockfiles", notParsed: [], nothingToScan: true },
      zizmor: {
        state: "not_checked",
        reason: "no workflows",
        notParsed: { paths: [], unnamed: 0 },
        nothingToScan: true,
      },
    });
    const previous = [stored(p), stored(w)];
    const { scan } = await runScan(localRequest(ws, { previous }), scanDeps(ws, scanners).deps);
    assert.deepEqual(
      [lane(scan, "osv").state, lane(scan, "zizmor").state],
      ["not_checked", "not_checked"],
    );
    for (const gone of [p, w]) {
      const f = byFp(scan.findings, gone.fingerprint);
      assert.deepEqual([f?.notChecked, f?.lifecycle], [false, "not_observed"]);
    }
    // Lockfiles that are there but unreadable are a lane that didn't finish
    const { scanners: unreadable } = fakeScanners({
      osv: {
        state: "not_checked",
        reason: "none read",
        notParsed: ["x.lock"],
        nothingToScan: false,
      },
    });
    const again = localRequest(ws, { previous: [stored(unread)] });
    const second = await runScan(again, scanDeps(ws, unreadable).deps);
    assert.equal(byFp(second.scan.findings, unread.fingerprint)?.notChecked, true);
  });

  test("partial lanes: a lockfile OSV couldn't read, and Betterleaks' kept report", async () => {
    ws = await workspace(FILES);
    const kept = secret();
    const missed = secret({ path: "src/other.ts" });
    const { scanners } = fakeScanners({
      osv: { ...osvDone([pkg()]), partial: true, notParsed: ["broken/pnpm-lock.yaml"] },
      tree: {
        ...done([kept]),
        state: "failed",
        failure: "exit_code",
        message: "Betterleaks failed (exit code 1)",
        action: "retry",
        partial: true,
      },
    });
    const request = localRequest(ws, { previous: [stored(missed)] });
    const { scan } = await runScan(request, scanDeps(ws, scanners).deps);
    const osv = lane(scan, "osv");
    assert.deepEqual(
      [osv.state, osv.partial, osv.notParsed],
      ["done", true, ["broken/pnpm-lock.yaml"]],
    );
    const bl = lane(scan, "betterleaks");
    assert.deepEqual([bl.state, bl.partial, bl.findings], ["failed", true, null]);
    assert.equal(byFp(scan.findings, kept.fingerprint)?.observed, true);
    assert.equal(byFp(scan.findings, missed.fingerprint)?.notChecked, true);
  });

  test("history off: the lane isn't run, and history-only findings carry forward", async () => {
    ws = await workspace(FILES);
    const old = secret({ lanes: ["betterleaks-history"], path: "old.js" });
    const { scanners, calls } = fakeScanners();
    const { scan } = await runScan(
      localRequest(ws, { previous: [stored(old)] }),
      scanDeps(ws, scanners).deps,
    );
    assert.equal(calls.history.length, 0);
    assert.equal(byFp(scan.findings, old.fingerprint)?.notChecked, true);
    assert.equal(scan.source.history, false);
  });

  test("history on: a mirror of the folder, after the other three lanes, merged with the tree", async () => {
    ws = await workspace(FILES);
    const commit = "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090";
    const inTree = secret();
    const inHistory = secret({ lanes: ["betterleaks-history"], commits: [commit] });
    const onlyHistory = secret({
      lanes: ["betterleaks-history"],
      path: "old.js",
      commits: [commit],
    });
    const { scanners, calls } = fakeScanners({
      tree: done([inTree]),
      history: {
        ...done([inHistory, onlyHistory]),
        commitDates: { [commit]: "2026-11-01T00:00:00Z" },
      },
    });
    const { scan } = await runScan(
      localRequest(ws, { history: true }),
      scanDeps(ws, scanners).deps,
    );
    assert.deepEqual(calls.history[0]?.source, {
      kind: "local",
      folder: await realpath(ws.project),
    });
    const historyStart = calls.order.indexOf("betterleaks-history:start");
    for (const name of ["osv", "betterleaks", "zizmor"]) {
      assert.ok(calls.order.indexOf(`${name}:end`) < historyStart, `${name} ends first`);
    }
    const merged = byFp(scan.findings, inTree.fingerprint);
    assert.ok(merged?.kind === "secret");
    assert.deepEqual(merged.lanes, ["betterleaks", "betterleaks-history"]);
    assert.deepEqual(merged.secret.commits, [commit]);
    assert.equal(lane(scan, "betterleaks-history").state, "done");
    // A secret seen only in history has no excerpt: the working tree isn't where it was
    assert.equal(scan.excerpts[onlyHistory.fingerprint], undefined);
  });

  test("a staged copy that's too large fails only Betterleaks, and carries its findings", async () => {
    ws = await workspace({ ...FILES, ".gitleaksignore": "x", "big.bin": "y".repeat(400) });
    const s = secret();
    const { scanners, calls } = fakeScanners({ osv: osvDone([pkg()]) });
    const { deps } = scanDeps(ws, scanners, {
      localLimits: {
        maxEntries: 200_000,
        maxTotalBytes: 100,
        maxDepth: 64,
        maxPathBytes: 1024,
        maxFileBytes: 20 * 1024 * 1024,
      },
    });
    const { scan } = await runScan(localRequest(ws, { previous: [stored(s)] }), deps);
    assert.equal(scan.status, "done");
    assert.equal(calls.tree.length, 0);
    const bl = lane(scan, "betterleaks");
    assert.equal(bl.state, "failed");
    assert.match(String((bl.error as { message: string }).message), /too large to copy/);
    assert.equal(lane(scan, "osv").state, "done");
    assert.equal(byFp(scan.findings, s.fingerprint)?.notChecked, true);
    assert.ok(scan.repoConfigs.some((c) => c.path === ".gitleaksignore"));
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });
});

describe("runScan: cancelling and failing", () => {
  test("cancel mid-scan: every lane stops, temp folders go, nothing is recorded", async () => {
    ws = await workspace({ ...FILES, ".gitleaksignore": "x" });
    const controller = new AbortController();
    const stopping = (req: { signal?: AbortSignal | undefined }) => {
      setImmediate(() => controller.abort());
      return untilAborted({ state: "cancelled" as const })(req);
    };
    const { scanners, calls } = fakeScanners({
      osv: stopping,
      tree: untilAborted({ state: "cancelled" as const }),
      zizmor: untilAborted({ state: "cancelled" as const }),
    });
    const { deps } = scanDeps(ws, scanners, { signal: controller.signal });
    const { scan } = await runScan(
      localRequest(ws, { history: true, previous: [stored(secret())] }),
      deps,
    );
    assert.equal(scan.status, "cancelled");
    assert.deepEqual(scan.findings, []);
    assert.deepEqual(scan.excerpts, {});
    assert.ok(calls.tree[0]?.root.betterleaksPath?.includes("patchit-stage-"));
    assert.equal(calls.history.length, 0);
    for (const l of scan.lanes) {
      if (l.lane === "betterleaks-history") continue;
      assert.deepEqual([l.state, l.reason], ["not_checked", CANCELLED_REASON]);
    }
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });

  test("a source that can't be brought in fails the scan and records nothing else", async () => {
    ws = await workspace(FILES);
    const { scanners, calls } = fakeScanners();
    const { deps, events } = scanDeps(ws, scanners);
    const request = localRequest(ws, {
      source: { kind: "local", label: "gone", path: `${ws.project}-missing` },
    });
    const { scan } = await runScan(request, deps);
    assert.equal(scan.status, "failed");
    assert.equal(scan.error?.code, "invalid_path");
    assert.deepEqual([scan.lanes, scan.findings, scan.repoConfigs], [[], [], []]);
    assert.equal(calls.order.length, 0);
    assert.deepEqual(
      events.map((e) => e.event),
      ["scan.status"],
    );
    assert.ok(!JSON.stringify(scan).includes(ws.project));
  });
});

describe("runScan: events", () => {
  test("in order, each one valid for the SSE stream", async () => {
    ws = await workspace(FILES);
    const { scanners } = fakeScanners({ tree: done([secret()]) });
    const { deps, events } = scanDeps(ws, scanners);
    await runScan(localRequest(ws), deps);
    for (const e of events) scanEvent.parse(e);
    const seen = events.map((e) =>
      e.event === "lane.status"
        ? `${e.data.lane}:${e.data.state}`
        : `${e.event}:${"status" in e.data ? e.data.status : ""}`,
    );
    assert.equal(seen[0], "scan.status:running");
    const order = (name: string) => seen.filter((s) => s.startsWith(`${name}:`));
    for (const name of ["osv", "betterleaks", "zizmor"]) {
      assert.deepEqual(order(name), [`${name}:queued`, `${name}:running`, `${name}:done`]);
    }
    assert.deepEqual(order("betterleaks-history"), [
      "betterleaks-history:queued",
      "betterleaks-history:not_checked",
    ]);
    // The lanes are queued together before any starts
    assert.ok(seen.indexOf("zizmor:queued") < seen.indexOf("osv:running"));
  });

  test("a lane that throws is a failed lane, and the others still count", async () => {
    ws = await workspace(FILES);
    const p = pkg();
    const { scanners } = fakeScanners({
      osv: osvDone([p]),
      zizmor: async () => {
        throw new Error(`boom at ${ws.project}`);
      },
    });
    const { scan } = await runScan(
      localRequest(ws, { previous: [notObserved(workflow())] }),
      scanDeps(ws, scanners).deps,
    );
    assert.equal(lane(scan, "zizmor").state, "failed");
    assert.ok(!JSON.stringify(scan).includes(ws.project));
    assert.equal(byFp(scan.findings, p.fingerprint)?.observed, true);
  });
});
