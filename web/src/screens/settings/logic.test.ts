import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DailyStatus, Doctor } from "@patchit/core/api/doctor";
import {
  capEdit,
  dailyOutcome,
  dailyPoll,
  doctorPoll,
  modelOrNull,
  modelsWait,
  POLL_MS,
  parseCap,
  parseGithubApp,
  REFRESH_WAIT_MS,
  RUN_WAIT_MS,
  scannerActions,
  threatRefreshed,
} from "./logic.ts";

const repoId = "7f1c2a9e-1b2c-4d3e-8f4a-5b6c7d8e9f01";
const scanId = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function doctor(over: Partial<Doctor> = {}): Doctor {
  return {
    platform: "win-x64",
    mode: "npx",
    version: "0.1.0",
    scanners: [
      { tool: "osv-scanner", version: "v2.7.1", state: "ok", message: null },
      { tool: "betterleaks", version: "v1.10.1", state: "ok", message: null },
      { tool: "zizmor", version: "v1.32.0", state: "ok", message: null },
    ],
    git: { found: true, version: "2.51.0" },
    threat: {
      kev: { state: "fresh", fetchedAt: "2026-11-21T09:00:00Z", catalogVersion: "1", error: null },
      epss: {
        state: "fresh",
        fetchedAt: "2026-11-21T09:00:00Z",
        scoreDate: "2026-11-20",
        modelVersion: "v1",
        error: null,
      },
      osvOffline: { downloadedAt: null },
    },
    dataDir: "/data",
    keyStore: { backend: "keychain", available: true, message: null },
    corruptFiles: [],
    newerFiles: [],
    ...over,
  };
}

const withState = (state: Doctor["scanners"][number]["state"]) => {
  const d = doctor();
  return doctor({ scanners: d.scanners.map((s, i) => (i === 1 ? { ...s, state } : s)) });
};

describe("dailyOutcome", () => {
  const error = (code: string) => ({ code, message: "m" });
  test("ok is scanned, upload and GitHub refusals are skipped, the rest failed", () => {
    assert.equal(dailyOutcome({ repoId, ok: true, scanId, error: null }), "scanned");
    for (const code of ["reupload_required", "github_not_connected"]) {
      assert.equal(
        dailyOutcome({ repoId, ok: false, scanId: null, error: error(code) }),
        "skipped",
      );
    }
    const busy: DailyStatus["lastResult"][number] = {
      repoId,
      ok: false,
      scanId: null,
      error: error("scan_in_progress"),
    };
    assert.equal(dailyOutcome(busy), "failed");
    assert.equal(dailyOutcome({ repoId, ok: false, scanId, error: null }), "failed");
  });
});

describe("scannerActions", () => {
  test("all ok needs nothing; missing, changed or failed needs an install", () => {
    assert.deepEqual(scannerActions(doctor()), {
      canInstall: true,
      installing: false,
      needed: false,
      reason: null,
    });
    for (const state of ["not_installed", "changed", "failed"] as const) {
      assert.equal(scannerActions(withState(state)).needed, true);
    }
    assert.equal(scannerActions(withState("not_available")).needed, false);
  });

  test("installing blocks another install; Docker never installs", () => {
    assert.equal(scannerActions(withState("installing")).canInstall, false);
    const docker = scannerActions(doctor({ mode: "docker" }));
    assert.equal(docker.canInstall, false);
    assert.match(docker.reason ?? "", /Docker image/);
  });
});

describe("polling", () => {
  const since = new Date("2026-11-21T10:00:00Z").getTime();

  test("threat data counts as refreshed once both dates pass the click", () => {
    assert.equal(threatRefreshed(doctor(), since), false);
    const d = doctor();
    const fresh = doctor({
      threat: {
        ...d.threat,
        kev: { ...d.threat.kev, fetchedAt: "2026-11-21T10:00:05Z" },
        epss: { ...d.threat.epss, fetchedAt: "2026-11-21T10:00:06Z" },
      },
    });
    assert.equal(threatRefreshed(fresh, since), true);
    assert.equal(doctorPoll(fresh, since, since + 1000), false);
  });

  test("doctor polls while installing, or for a minute after Refresh", () => {
    assert.equal(doctorPoll(withState("installing"), null, since), POLL_MS);
    assert.equal(doctorPoll(doctor(), null, since), false);
    assert.equal(doctorPoll(doctor(), since, since + 1000), POLL_MS);
    assert.equal(doctorPoll(doctor(), since, since + REFRESH_WAIT_MS + 1), false);
  });

  test("daily polls while running, or briefly after Run now", () => {
    const idle: DailyStatus = {
      enabled: true,
      running: false,
      lastRunAt: null,
      nextRunAt: null,
      lastResult: [],
    };
    assert.equal(dailyPoll({ ...idle, running: true }, null, since), POLL_MS);
    assert.equal(dailyPoll(idle, null, since), false);
    assert.equal(dailyPoll(idle, since, since + 1000), POLL_MS);
    assert.equal(dailyPoll(idle, since, since + RUN_WAIT_MS), false);
  });
});

describe("fields", () => {
  test("the cap is a whole number from 0 to 1,000", () => {
    assert.equal(parseCap(" 50 "), 50);
    assert.equal(parseCap("0"), 0);
    assert.equal(parseCap("1000"), 1000);
    for (const bad of ["", "-1", "1001", "2.5", "1e3", "ten", "99999"]) {
      assert.equal(parseCap(bad), null, bad);
    }
  });

  test("the cap saves only a changed, valid number", () => {
    assert.deepEqual(capEdit(" 20 ", 20), { kind: "same" });
    assert.deepEqual(capEdit("30", 20), { kind: "save", cap: 30 });
    assert.deepEqual(capEdit("0", 20), { kind: "save", cap: 0 });
    assert.deepEqual(capEdit("", 20), { kind: "bad" });
    assert.deepEqual(capEdit("1001", 20), { kind: "bad" });
  });

  test("models are asked for only once the provider has its address and key", () => {
    assert.equal(modelsWait(null, null, false, false), "provider");
    assert.equal(modelsWait("anthropic", null, true, false), "key");
    assert.equal(modelsWait("anthropic", null, true, true), "ready");
    assert.equal(modelsWait("gemini", null, true, true), "ready");
    assert.equal(modelsWait("ollama", null, false, false), "url");
    assert.equal(modelsWait("ollama", "http://127.0.0.1:11434", false, false), "ready");
    assert.equal(modelsWait("openai-compatible", null, false, true), "url");
    assert.equal(
      modelsWait("openai-compatible", "https://llm.example.com/v1", false, false),
      "ready",
    );
  });

  test("an empty model clears it", () => {
    assert.equal(modelOrNull("  "), null);
    assert.equal(modelOrNull(" claude-haiku-5-5 "), "claude-haiku-5-5");
    assert.equal(modelOrNull("m".repeat(300))?.length, 200);
  });

  test("your own GitHub App: an empty client ID goes back, and only the documented shapes pass", () => {
    assert.deepEqual(parseGithubApp(" ", "my-app"), {
      ok: true,
      patch: { clientId: null, appSlug: null },
    });
    assert.deepEqual(parseGithubApp(" Iv23liAbc.123 ", ""), {
      ok: true,
      patch: { clientId: "Iv23liAbc.123", appSlug: null },
    });
    assert.deepEqual(parseGithubApp("Iv23liAbc", " my-app "), {
      ok: true,
      patch: { clientId: "Iv23liAbc", appSlug: "my-app" },
    });
    for (const bad of ["Iv23 li", "Iv23/li", "a".repeat(101)]) {
      assert.equal(parseGithubApp(bad, "").ok, false, bad);
    }
    const slug = parseGithubApp("Iv23liAbc", "My_App");
    assert.equal(slug.ok === false && slug.field, "appSlug");
  });
});
