import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { appInfo } from "@patchit/core/api/app";
import { dailyStatus, doctor } from "@patchit/core/api/doctor";
import { type Api, addLocal, openApi } from "../../test/fixtures/api/harness.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

describe("app, doctor, threat data and the daily job", () => {
  test("GET /api/app tells the mode, roots and features", async () => {
    api = await openApi({ git: { path: "/usr/bin/git" } });
    const info = appInfo.parse(await (await api.call("GET", "/api/app")).json());
    assert.deepEqual(info.features, { githubApp: false, keychain: true, history: true });
    assert.equal(info.localRoots, null);
    await api.close();
    api = await openApi({ mode: "docker" });
    const docker = appInfo.parse(await (await api.call("GET", "/api/app")).json());
    assert.deepEqual(docker.localRoots, ["/src"]);
    assert.deepEqual(docker.features, { githubApp: false, keychain: false, history: false });
  });

  test("doctor reports scanners, git, threat data, the key store and bad files", async () => {
    api = await openApi();
    await writeFile(join(api.s.dataDir, "settings.json"), "{ not json");
    await api.s.store.settings.load();
    const report = doctor.parse(await (await api.call("GET", "/api/doctor")).json());
    assert.deepEqual(
      report.scanners.map((s) => [s.tool, s.state]),
      [
        ["osv-scanner", "ok"],
        ["betterleaks", "ok"],
        ["zizmor", "ok"],
      ],
    );
    assert.deepEqual(report.git, { found: false, version: null });
    assert.equal(report.threat.kev.state, "missing");
    assert.deepEqual(report.keyStore, { backend: "keychain", available: true, message: null });
    assert.equal(report.dataDir, api.s.dataDir);
    assert.deepEqual(
      report.corruptFiles.map((f) => f.path),
      ["settings.json"],
    );
    assert.deepEqual(report.newerFiles, []);
  });

  test("install runs in the background; reinstall waits for scans; Docker's are fixed", async () => {
    api = await openApi();
    assert.equal((await api.call("POST", "/api/doctor/install", { reinstall: false })).status, 202);
    assert.deepEqual(api.scanners.installs, [false]);
    let release = () => {};
    api.lanes.hold = new Promise((resolve) => {
      release = resolve;
    });
    const id = await addLocal(api);
    await api.call("POST", `/api/repos/${id}/scans`, { history: false, trigger: "user" });
    const busy = await api.call("POST", "/api/doctor/install", { reinstall: true });
    assert.equal(await errorCode(busy), "scan_in_progress");
    release();
    await api.s.scans.idle();
    const bad = await api.call("POST", "/api/doctor/install", { reinstall: "yes" });
    assert.equal(await errorCode(bad), "invalid_request");
    await api.close();
    api = await openApi({ mode: "docker" });
    const docker = await api.call("POST", "/api/doctor/install", { reinstall: true });
    assert.equal(docker.status, 422);
    assert.equal(await errorCode(docker), "invalid_state");
  });

  test("threat refresh and a daily run start in the background", async () => {
    api = await openApi();
    assert.equal((await api.call("POST", "/api/threat/refresh", {})).status, 202);
    assert.equal(api.threat.refreshes, 1);
    const before = dailyStatus.parse(await (await api.call("GET", "/api/daily")).json());
    assert.deepEqual([before.enabled, before.running, before.lastRunAt], [true, false, null]);
    const id = await addLocal(api);
    assert.equal((await api.call("POST", "/api/daily/run", {})).status, 202);
    await api.s.daily.runNow();
    const after = dailyStatus.parse(await (await api.call("GET", "/api/daily")).json());
    assert.equal(after.running, false);
    assert.deepEqual(
      after.lastResult.map((r) => [r.repoId, r.ok]),
      [[id, true]],
    );
    const extra = await api.call("POST", "/api/daily/run", { now: true });
    assert.equal(await errorCode(extra), "invalid_request");
  });
});
