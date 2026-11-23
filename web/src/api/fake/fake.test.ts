import assert from "node:assert/strict";
import { test } from "node:test";
import {
  explanationResponse,
  modelsResponse,
  previewResponse,
  providersResponse,
} from "@patchit/core/api/ai";
import { appInfo } from "@patchit/core/api/app";
import { dailyStatus, doctor } from "@patchit/core/api/doctor";
import { type ScanEvent, scanEvent } from "@patchit/core/api/events";
import { findingResponse } from "@patchit/core/api/finding-detail";
import { findingsResponse } from "@patchit/core/api/findings";
import {
  deviceFlowStart,
  deviceFlowStatus,
  githubReposResponse,
  githubStatus,
} from "@patchit/core/api/github";
import { keysResponse } from "@patchit/core/api/keys";
import { batchPromptResponse, promptResponse } from "@patchit/core/api/prompts";
import { repoListResponse } from "@patchit/core/api/repos";
import { scanListResponse, scanResponse } from "@patchit/core/api/scans";
import { settings } from "@patchit/core/api/settings";
import { statsResponse } from "@patchit/core/api/stats";
import { createIgnoresResponse, doneResponse } from "@patchit/core/api/triage";
import type { ApiResult } from "../client.ts";
import { createFakeClient } from "./client.ts";
import { fp, repoIds, units } from "./ids.ts";
import { setScenario } from "./scenario.ts";

type Schema = { safeParse(value: unknown): { success: boolean; error?: unknown } };

function data<T>(result: ApiResult<T>): T {
  if (!result.ok) assert.fail(`the fake answered ${result.failure.error.code}`);
  return result.data;
}

function parses(schema: Schema, value: unknown, what: string) {
  const parsed = schema.safeParse(value);
  assert.equal(parsed.success, true, `${what}: ${JSON.stringify(parsed.error)}`);
}

const fast = () => createFakeClient({ delayMs: 0, tickMs: 0 });

function collect(watch: (listener: (e: ScanEvent) => void) => () => void): Promise<ScanEvent[]> {
  return new Promise((resolve) => {
    const events: ScanEvent[] = [];
    watch((event) => {
      events.push(event);
      if (event.event === "stream.end") resolve(events);
    });
  });
}

test("every fake response parses with its schema", async () => {
  const api = fast();
  const checkout = repoIds.checkout;
  parses(appInfo, data(await api.getApp()), "app");
  const repos = data(await api.listRepos());
  parses(repoListResponse, repos, "repos");
  parses(githubStatus, data(await api.getGithub()), "github");
  parses(githubReposResponse, data(await api.listGithubRepos()), "github repos");
  parses(settings, data(await api.getSettings()), "settings");
  parses(keysResponse, data(await api.listKeys()), "keys");
  parses(doctor, data(await api.getDoctor()), "doctor");
  parses(dailyStatus, data(await api.getDaily()), "daily");
  parses(providersResponse, data(await api.listProviders()), "providers");
  parses(modelsResponse, data(await api.listModels()), "models");
  for (const repo of repos.repos) {
    parses(statsResponse, data(await api.getStats(repo.id)), `stats ${repo.label}`);
    const list = data(await api.listScans(repo.id));
    parses(scanListResponse, list, `scans ${repo.label}`);
    for (const scan of list.scans) {
      parses(scanResponse, data(await api.getScan(scan.id)), `scan ${scan.id}`);
    }
    parses(findingsResponse, data(await api.listFindings(repo.id, "latest")), repo.label);
  }
  const findings = data(await api.listFindings(checkout, "latest"));
  for (const f of findings.findings) {
    parses(findingResponse, data(await api.getFinding(checkout, f.fingerprint)), f.title);
  }
  for (const u of findings.units) {
    parses(promptResponse, data(await api.getPrompt(checkout, u.unitId)), `prompt ${u.title}`);
    parses(
      previewResponse,
      data(await api.previewAi({ repoId: checkout, unitId: u.unitId })),
      u.title,
    );
    const explained = await api.getExplanation(checkout, u.unitId);
    if (explained.ok) parses(explanationResponse, explained.data, `explanation ${u.title}`);
  }
  parses(batchPromptResponse, data(await api.batchPrompts(checkout, { all: true })), "batch");
});

test("the fake findings cover every tab and the signals the screens show", async () => {
  const {
    findings,
    counts,
    units: list,
  } = data(await fast().listFindings(repoIds.checkout, "latest"));
  assert.deepEqual(counts, {
    open: 10,
    ignored: 2,
    suppressed: 2,
    fixed: 2,
    provisionallyIgnored: 1,
  });
  assert.ok(findings.some((f) => f.ids.some((id) => id.startsWith("MAL-"))));
  assert.ok(findings.some((f) => f.kev !== null && f.rank === 2));
  assert.ok(findings.some((f) => f.rankChange !== null));
  assert.ok(findings.some((f) => f.ignore?.expiry.kind === "date"));
  assert.ok(findings.some((f) => f.ignore?.expiry.kind === "fix_available"));
  assert.ok(list.some((u) => u.fingerprints.length > 1));
  const ranks = findings.flatMap((f) => (f.rank === null ? [] : [f.rank]));
  assert.deepEqual(ranks, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test("a fake scan's events all parse, in the order the contract gives", async () => {
  setScenario({ scan: "osv_timeout", ai: "agreed" });
  const api = fast();
  const { scanId } = data(
    await api.startScan(repoIds.checkout, { history: false, trigger: "user" }),
  );
  const events = await collect((listener) => api.watchScan(scanId, listener));
  for (const event of events) parses(scanEvent, event, event.event);
  assert.equal(events[0]?.event, "snapshot");
  assert.equal(events.at(-1)?.event, "stream.end");
  const osv = events.findLast((e) => e.event === "lane.status" && e.data.lane === "osv");
  assert.equal(osv?.event === "lane.status" && osv.data.findings, null);
  const after = data(await api.listFindings(repoIds.checkout, "latest"));
  assert.ok(after.findings.filter((f) => f.kind === "package").every((f) => f.notCheckedInLatest));
  setScenario({ scan: "clean", ai: "ask_first" });
});

test("the AI pass waits for consent, then resumes", async () => {
  setScenario({ ai: "ask_first" });
  const api = fast();
  const { scanId } = data(
    await api.startScan(repoIds.checkout, { history: false, trigger: "user" }),
  );
  const first = await collect((listener) => api.watchScan(scanId, listener));
  const waiting = first.findLast((e) => e.event === "ai.progress");
  assert.equal(waiting?.event === "ai.progress" && waiting.data.state, "awaiting_consent");
  const preview = data(await api.previewAi({ repoId: repoIds.checkout, unitId: units.kev.id }));
  assert.equal(preview.consentNeeded, true);
  const resumed = collect((listener) => api.watchScan(scanId, listener));
  data(
    await api.grantConsent({
      provider: preview.provider,
      baseUrl: preview.baseUrl,
      trainsOnInput: preview.trainsOnInput,
    }),
  );
  const second = await resumed;
  const last = second.findLast((e) => e.event === "ai.progress");
  assert.equal(last?.event === "ai.progress" && last.data.state, "done");
});

test("ignoring moves a finding out of Open and renumbers the ranks", async () => {
  const api = fast();
  const created = data(
    await api.createIgnores(repoIds.checkout, {
      fingerprints: [fp.kev],
      reason: "fix_started",
      justification: null,
      comment: null,
      expiry: { kind: "none" },
      fromAiSuggestion: false,
    }),
  );
  parses(createIgnoresResponse, created, "ignores");
  const after = data(await api.listFindings(repoIds.checkout, "latest"));
  assert.equal(after.counts.open, 9);
  assert.equal(after.findings.find((f) => f.fingerprint === fp.aws)?.rank, 2);
});

test("device flow states follow the prototype switch", async () => {
  const api = fast();
  const start = data(await api.startDeviceFlow());
  parses(deviceFlowStart, start, "device start");
  for (const device of ["pending", "expired", "denied", "failed", "connected"] as const) {
    setScenario({ device });
    const status = data(await api.getDeviceFlow(start.flowId));
    parses(deviceFlowStatus, status, device);
    assert.equal(status.state, device);
  }
  setScenario({ device: "auto" });
});

test("a history scan runs the history lane, and is refused as the server does without git", async () => {
  setScenario({ ai: "agreed" });
  const api = fast();
  const { scanId } = data(
    await api.startScan(repoIds.checkout, { history: true, trigger: "user" }),
  );
  const events = await collect((listener) => api.watchScan(scanId, listener));
  const lanes = events.flatMap((e) => (e.event === "lane.status" ? [e.data.lane] : []));
  assert.ok(lanes.includes("betterleaks-history"));
  assert.equal(data(await api.getScan(scanId)).scan.source.history, true);

  setScenario({ git: false });
  const app = data(await api.getApp());
  assert.deepEqual([app.features.history, data(await api.getDoctor()).git.found], [false, false]);
  const refused = await api.startScan(repoIds.checkout, { history: true, trigger: "user" });
  assert.equal(refused.ok ? null : refused.failure.error.code, "invalid_state");
  setScenario({ git: true, ai: "ask_first" });
});

test("Mark done: both states in the fake data, marked, unmarked, settled by a scan", async () => {
  setScenario({ scan: "clean", ai: "auto_off" });
  const api = fast();
  const repo = repoIds.checkout;
  const doneOf = async (fingerprint: string) =>
    data(await api.listFindings(repo, "latest")).findings.find((f) => f.fingerprint === fingerprint)
      ?.done ?? null;
  assert.equal((await doneOf(fp.jwt))?.state, "waiting");
  assert.equal((await doneOf(fp.artipacked))?.state, "still_found");
  parses(doneResponse, data(await api.markDone(repo, [fp.kev])), "done");
  assert.equal((await doneOf(fp.kev))?.state, "waiting");
  data(await api.unmarkDone(repo, fp.kev));
  assert.equal(await doneOf(fp.kev), null);
  const again = await api.unmarkDone(repo, fp.kev);
  assert.equal(!again.ok && again.failure.error.code, "not_found");
  const ignored = await api.markDone(repo, [fp.imgResize]);
  assert.equal(!ignored.ok && ignored.failure.error.code, "invalid_state");

  const { scanId } = data(await api.startScan(repo, { history: false, trigger: "user" }));
  await collect((listener) => api.watchScan(scanId, listener));
  const after = data(await api.listFindings(repo, "latest")).findings;
  const jwt = after.find((f) => f.fingerprint === fp.jwt);
  assert.deepEqual([jwt?.lifecycle, jwt?.done], ["not_observed", null]);
  assert.equal(after.find((f) => f.fingerprint === fp.artipacked)?.done?.state, "still_found");
  setScenario({ scan: "clean", ai: "ask_first" });
});
