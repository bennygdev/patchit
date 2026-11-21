import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import { dailyStatus, doctor, installRequest } from "./doctor.ts";

const report = {
  platform: "win32-x64",
  mode: "npx",
  version: "0.1.0",
  scanners: [{ tool: "zizmor", version: "1.32.0", state: "ok", message: null }],
  git: { found: true, version: "2.53.0" },
  threat: {
    kev: {
      state: "fresh",
      fetchedAt: "2026-11-21T00:00:02Z",
      catalogVersion: "2026.11.20",
      error: null,
    },
    epss: {
      state: "stale",
      fetchedAt: "2026-11-19T00:00:03Z",
      scoreDate: "2026-11-18",
      modelVersion: "v2025.03.14",
      error: "The EPSS download was cut off. patchit kept the previous file.",
    },
    osvOffline: { downloadedAt: null },
  },
  dataDir: "C:\\Users\\sam\\AppData\\Local\\patchit",
  keyStore: { backend: "keychain", available: true, message: null },
  corruptFiles: [],
  newerFiles: [],
};

test("a doctor report parses, and refuses unknown fields", () => {
  assert.equal(doctor.safeParse(report).success, true);
  assert.equal(doctor.safeParse({ ...report, env: {} }).success, false);
});

test("scanner and threat states are the known ones", () => {
  const scanners = [{ ...report.scanners[0], state: "great" }];
  assert.equal(doctor.safeParse({ ...report, scanners }).success, false);
  const threat = { ...report.threat, kev: { ...report.threat.kev, state: "old" } };
  assert.equal(doctor.safeParse({ ...report, threat }).success, false);
});

test("the daily job and install requests parse", () => {
  const daily = {
    enabled: true,
    running: false,
    lastRunAt: "2026-11-21T00:00:00Z",
    nextRunAt: "2026-11-22T00:00:00Z",
    lastResult: [{ repoId: ids.repo, ok: true, scanId: ids.scan, error: null }],
  };
  assert.equal(dailyStatus.safeParse(daily).success, true);
  assert.equal(installRequest.safeParse({ reinstall: true }).success, true);
  assert.equal(installRequest.safeParse({}).success, false);
});
