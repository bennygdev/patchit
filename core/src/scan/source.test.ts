import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
  done,
  fakeScanners,
  localRequest,
  scanDeps,
  type Workspace,
  workspace,
} from "../../test/fixtures/scan/fakes.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { listTree } from "../../test/fixtures/source/sandbox.ts";
import { githubTarball } from "../../test/fixtures/source/tar.ts";
import { batch } from "../../test/fixtures/source/uploads.ts";
import type { GithubFailure } from "../github/failures.ts";
import { createUploadStaging } from "../source/upload.ts";
import { runScan } from "./run-scan.ts";
import type { GithubPort, ScanRequest } from "./types.ts";

const SHA = "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090";
const TOKEN = fakeSecret("ghu", "_faketokenfaketokenfaketoken0001");

let ws: Workspace;
afterEach(async () => {
  await ws?.remove();
});

const stream = (bytes: Uint8Array, hold = false) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 64));
      if (!hold) {
        controller.enqueue(bytes.subarray(64));
        controller.close();
      }
    },
  });

function github(body: () => ReadableStream<Uint8Array>, refused: GithubFailure | null = null) {
  const asked: string[] = [];
  const port: GithubPort = {
    resolveCommit: async (owner, name, ref) => {
      asked.push(`commit ${owner}/${name} ${ref}`);
      return refused ?? { ok: true, sha: SHA, ref: "main" };
    },
    openTarball: async (owner, name, ref) => {
      asked.push(`tarball ${owner}/${name} ${ref}`);
      return { ok: true, body: body() };
    },
    accessToken: async () => ({ ok: true, token: TOKEN, kind: "app" }),
  };
  return { port, asked };
}

const githubRequest = (extra: Partial<ScanRequest> = {}): ScanRequest => ({
  ...localRequest(ws),
  source: { kind: "github", label: "octo/app", owner: "octo", name: "app", ref: null },
  ...extra,
});

describe("runScan: GitHub sources", () => {
  test("the resolved commit's tarball, extracted, scanned and removed", async () => {
    ws = await workspace({});
    const tarball = githubTarball([
      { path: "src/", type: "5" },
      { path: "src/a.ts", body: "x\n".repeat(30) },
      { path: ".gitleaksignore", body: "hidden" },
    ]);
    const gh = github(() => stream(tarball));
    const { scanners, calls } = fakeScanners({ tree: done() });
    const { deps, events } = scanDeps(ws, scanners, { github: gh.port });
    const { scan } = await runScan(githubRequest({ history: true }), deps);
    assert.equal(scan.status, "done");
    assert.deepEqual([scan.source.commit, scan.source.ref], [SHA, "main"]);
    assert.deepEqual(gh.asked, ["commit octo/app null", `tarball octo/app ${SHA}`]);
    assert.equal(calls.tree[0]?.root.kind, "github");
    assert.deepEqual(calls.history[0]?.source, {
      kind: "github",
      owner: "octo",
      repo: "app",
      token: TOKEN,
    });
    assert.ok(scan.repoConfigs.some((c) => c.path === ".gitleaksignore"));
    assert.ok(events.some((e) => e.event === "source.progress" && e.data.bytes === tarball.length));
    assert.ok(!JSON.stringify(scan).includes(TOKEN));
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });

  test("not connected, a refused commit, and an unsafe archive fail the scan", async () => {
    ws = await workspace({});
    const { scanners, calls } = fakeScanners();
    const none = await runScan(githubRequest(), scanDeps(ws, scanners).deps);
    assert.deepEqual([none.scan.status, none.scan.error?.code], ["failed", "github_not_connected"]);

    const refused: GithubFailure = {
      ok: false,
      code: "not_found",
      message: "GitHub doesn't know that repository, or the token can't see it.",
      retryAt: null,
      detail: null,
    };
    const gone = github(() => stream(new Uint8Array()), refused);
    const missing = await runScan(
      githubRequest(),
      scanDeps(ws, scanners, { github: gone.port }).deps,
    );
    assert.deepEqual(missing.scan.error?.code, "not_found");
    assert.deepEqual(gone.asked, ["commit octo/app null"]);

    const evil = githubTarball([{ path: "../escape.txt", body: "x" }]);
    const unsafe = github(() => stream(evil));
    const bad = await runScan(
      githubRequest(),
      scanDeps(ws, scanners, { github: unsafe.port }).deps,
    );
    assert.deepEqual([bad.scan.status, bad.scan.error?.code], ["failed", "unsafe_archive"]);
    assert.equal(calls.order.length, 0);
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });

  test("a cancel during the download stops it and leaves nothing behind", {
    timeout: 10_000,
  }, async () => {
    ws = await workspace({});
    const controller = new AbortController();
    const tarball = githubTarball([{ path: "a.ts", body: "x".repeat(4096) }]);
    const gh = github(() => {
      // Later than the first chunk, so the cancel finds a read waiting on the network
      setTimeout(() => controller.abort(), 50);
      return stream(tarball, true);
    });
    const { scanners, calls } = fakeScanners();
    const { deps } = scanDeps(ws, scanners, { github: gh.port, signal: controller.signal });
    const { scan } = await runScan(githubRequest(), deps);
    assert.equal(scan.status, "cancelled");
    assert.equal(calls.order.length, 0);
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });
});

describe("runScan: uploads", () => {
  test("the finished upload is scanned, then removed", async () => {
    ws = await workspace({});
    const made = await createUploadStaging({ tmpRoot: ws.tmpRoot, fileCount: 1, totalBytes: 2 });
    assert.ok(made.ok);
    if (!made.ok) return;
    await made.staging.addBatch(batch([["a.txt", "hi"]]));
    const { scanners, calls } = fakeScanners();
    const request = localRequest(ws, {
      history: true,
      source: { kind: "upload", label: "picked", staging: made.staging },
    });
    const { scan } = await runScan(request, scanDeps(ws, scanners).deps);
    assert.equal(scan.status, "done");
    assert.equal(calls.tree[0]?.root.kind, "upload");
    assert.equal(calls.history.length, 0);
    assert.equal(scan.lanes.find((l) => l.lane === "betterleaks-history")?.state, "not_checked");
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });

  test("a scan cancelled before it starts still removes the upload", async () => {
    ws = await workspace({});
    const made = await createUploadStaging({ tmpRoot: ws.tmpRoot, fileCount: 1, totalBytes: 2 });
    assert.ok(made.ok);
    if (!made.ok) return;
    await made.staging.addBatch(batch([["a.txt", "hi"]]));
    const controller = new AbortController();
    controller.abort();
    const { scanners } = fakeScanners();
    const request = localRequest(ws, {
      source: { kind: "upload", label: "picked", staging: made.staging },
    });
    const { scan } = await runScan(
      request,
      scanDeps(ws, scanners, { signal: controller.signal }).deps,
    );
    assert.equal(scan.status, "cancelled");
    assert.deepEqual(await listTree(ws.tmpRoot), []);
  });
});
