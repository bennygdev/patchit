import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { repoListResponse, repoResponse } from "@patchit/core/api/repos";
import { scanListResponse } from "@patchit/core/api/scans";
import { pkg, secret } from "../../test/fixtures/api/findings.ts";
import { type Api, addLocal, json, openApi, scanAndWait } from "../../test/fixtures/api/harness.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

describe("repositories", () => {
  test("adds a local folder by its real path, lists and gets it, refuses it twice", async () => {
    api = await openApi();
    const res = await api.call("POST", "/api/repos", { kind: "local", path: api.project });
    assert.equal(res.status, 201);
    const { repo } = repoResponse.parse(await res.json());
    assert.equal(repo.kind, "local");
    assert.equal(repo.local?.path, await realpath(api.project));
    assert.equal(repo.label, "project");
    assert.equal(repo.dailyRescan, true);
    assert.equal(repo.lastScan, null);

    const again = await api.call("POST", "/api/repos", { kind: "local", path: api.project });
    assert.equal(again.status, 409);
    const body = await json<{ error: { code: string; details: unknown[] } }>(again);
    assert.equal(body.error.code, "already_exists");
    assert.deepEqual(body.error.details, [{ repoId: repo.id }]);

    const listed = repoListResponse.parse(await (await api.call("GET", "/api/repos")).json());
    assert.deepEqual(
      listed.repos.map((r) => r.id),
      [repo.id],
    );
    const got = repoResponse.parse(await (await api.call("GET", `/api/repos/${repo.id}`)).json());
    assert.deepEqual(got.repo, repo);
  });

  test("refuses a path that's relative, missing or a file, and Docker paths outside /src", async () => {
    api = await openApi({ files: { "a.txt": "x" } });
    for (const path of ["project", join(api.project, "nope"), join(api.project, "a.txt")]) {
      const res = await api.call("POST", "/api/repos", { kind: "local", path });
      assert.equal(res.status, 400, path);
      assert.equal(await errorCode(res), "invalid_path");
    }
    await api.close();
    api = await openApi({ mode: "docker" });
    const res = await api.call("POST", "/api/repos", { kind: "local", path: api.project });
    assert.equal(await errorCode(res), "invalid_path");
  });

  test("zod refuses bad bodies and IDs before any work", async () => {
    api = await openApi();
    for (const body of [
      { kind: "local" },
      { kind: "local", path: api.project, extra: 1 },
      { kind: "github", owner: "-bad-", name: "x" },
      { kind: "elsewhere", path: "/" },
    ]) {
      const res = await api.call("POST", "/api/repos", body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(await errorCode(res), "invalid_request");
    }
    assert.equal(
      await errorCode(await api.call("GET", "/api/repos/not-a-uuid")),
      "invalid_request",
    );
    const unknown = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    assert.equal(await errorCode(await api.call("GET", `/api/repos/${unknown}`)), "not_found");
  });

  test("PATCH changes the label and daily re-scan; a ref is only for GitHub", async () => {
    api = await openApi();
    const id = await addLocal(api);
    const res = await api.call("PATCH", `/api/repos/${id}`, {
      label: "billing",
      dailyRescan: false,
    });
    const { repo } = repoResponse.parse(await res.json());
    assert.equal(repo.label, "billing");
    assert.equal(repo.dailyRescan, false);
    const ref = await api.call("PATCH", `/api/repos/${id}`, { ref: "main" });
    assert.equal(ref.status, 422);
    assert.equal(await errorCode(ref), "invalid_state");
  });

  test("GitHub repositories need a connection, then take GitHub's own names", async () => {
    api = await openApi();
    const body = { kind: "github", owner: "Harbour-Labs", name: "checkout" };
    const before = await api.call("POST", "/api/repos", body);
    assert.equal(await errorCode(before), "github_not_connected");
    const pat = await api.call("POST", "/api/github/pat", {
      token: `github_pat_${"x".repeat(40)}`,
    });
    assert.equal(pat.status, 200);
    const res = await api.call("POST", "/api/repos", body);
    assert.equal(res.status, 201);
    const { repo } = repoResponse.parse(await res.json());
    assert.deepEqual(repo.github, {
      owner: "harbour-labs",
      name: "checkout",
      defaultBranch: "main",
      ref: null,
      private: true,
    });
    assert.equal(
      await errorCode(await api.call("POST", "/api/repos", { ...body, owner: "harbour-labs" })),
      "already_exists",
    );
    const missing = await api.call("POST", "/api/repos", { ...body, name: "other" });
    assert.equal(await errorCode(missing), "not_found");
    const badRef = await api.call("POST", "/api/repos", { ...body, name: "x", ref: "a..b" });
    assert.equal(await errorCode(badRef), "invalid_request");
  });

  test("counts say their tiers and whether they come from the first scan, even mid-scan", async () => {
    api = await openApi();
    api.lanes.osv = [pkg()];
    api.lanes.tree = [secret()];
    const id = await addLocal(api);
    const summary = async () =>
      repoResponse.parse(await (await api.call("GET", `/api/repos/${id}`)).json()).repo;
    const first = await scanAndWait(api, id);
    const one = await summary();
    assert.equal(one.counts?.firstScan, true);
    assert.deepEqual(one.counts?.tiers, {
      malicious: 0,
      kev: 0,
      leaked_secret: 1,
      likely_exploited: 0,
      other: 1,
    });

    api.lanes.osv = [pkg(), pkg({ name: "evil", ids: ["MAL-2026-1"], aliases: [] })];
    const second = await scanAndWait(api, id);
    const two = await summary();
    assert.equal(two.counts?.firstScan, false);
    assert.equal(two.counts?.newSinceLast, 1);
    assert.equal(two.counts?.tiers.malicious, 1);

    // A newer scan still running doesn't change which finished scan the counts come from
    let release = (): void => undefined;
    api.lanes.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await api.call("POST", `/api/repos/${id}/scans`, { history: false, trigger: "user" });
    const running = await summary();
    assert.equal(running.lastScan?.status === "done", false);
    assert.equal(running.counts?.firstScan, false);
    release();
    await api.s.scans.idle();

    const list = scanListResponse.parse(
      await (await api.call("GET", `/api/repos/${id}/scans`)).json(),
    );
    const flags = new Map(list.scans.map((s) => [s.id, s.counts?.firstScan]));
    assert.equal(flags.get(first), true);
    assert.equal(flags.get(second), false);
  });

  test("Forget removes the repository, its scans and triage, and nothing else", async () => {
    api = await openApi();
    api.lanes.osv = [pkg()];
    api.lanes.tree = [secret()];
    const id = await addLocal(api);
    await scanAndWait(api, id);
    const other = await openApiSecondRepo(api);
    const res = await api.call("DELETE", `/api/repos/${id}`);
    assert.equal(res.status, 204);
    assert.equal(await errorCode(await api.call("GET", `/api/repos/${id}`)), "not_found");
    assert.equal(await errorCode(await api.call("GET", `/api/repos/${id}/scans`)), "not_found");
    assert.equal(await errorCode(await api.call("DELETE", `/api/repos/${id}`)), "not_found");
    assert.equal((await api.call("GET", `/api/repos/${other}`)).status, 200);
  });
});

async function openApiSecondRepo(a: Api): Promise<string> {
  const res = await a.call("POST", "/api/uploads", {
    label: "second",
    fileCount: 1,
    totalBytes: 2,
  });
  const { uploadId } = await json<{ uploadId: string }>(res);
  const files = [{ path: "a.txt", contentBase64: Buffer.from("hi").toString("base64") }];
  await a.call("POST", `/api/uploads/${uploadId}/files`, { files });
  const done = await a.call("POST", `/api/uploads/${uploadId}/finish`, { history: false });
  const { repoId } = await json<{ repoId: string }>(done);
  await a.s.scans.idle();
  return repoId;
}
