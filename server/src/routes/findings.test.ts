import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { findingResponse } from "@patchit/core/api/finding-detail";
import { findingsResponse } from "@patchit/core/api/findings";
import { batchPromptResponse, promptResponse } from "@patchit/core/api/prompts";
import { statsResponse } from "@patchit/core/api/stats";
import { baselineResponse, createIgnoresResponse } from "@patchit/core/api/triage";
import { pkg, secret, workflow } from "../../test/fixtures/api/findings.ts";
import { type Api, addLocal, json, openApi, scanAndWait } from "../../test/fixtures/api/harness.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const lines = (n: number, at: Record<number, string>) =>
  Array.from({ length: n }, (_, i) => at[i + 1] ?? `line ${i + 1}`).join("\n");

const FILES = {
  "src/config.ts": lines(12, { 3: "const apiKey = 'not-a-real-key';" }),
  ".github/workflows/ci.yml": lines(20, { 10: "      run: echo hello" }),
  "package-lock.json": "{}",
};

async function scanned(): Promise<{ repoId: string; scanId: string }> {
  api = await openApi({ files: FILES });
  api.lanes.osv = [pkg()];
  api.lanes.tree = [secret()];
  api.lanes.zizmor = [workflow()];
  const repoId = await addLocal(api);
  return { repoId, scanId: await scanAndWait(api, repoId) };
}

const IGNORE = {
  reason: "tolerable_risk",
  justification: null,
  comment: null,
  expiry: { kind: "none" },
  fromAiSuggestion: false,
};

describe("findings", () => {
  test("lists every finding with its tab counts and units, and a detail with its excerpt", async () => {
    const { repoId, scanId } = await scanned();
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.equal(list.scan.id, scanId);
    assert.deepEqual(list.counts, {
      open: 3,
      ignored: 0,
      suppressed: 0,
      fixed: 0,
      provisionallyIgnored: 0,
    });
    assert.equal(list.findings.length, 3);
    assert.deepEqual(list.units.map((u) => u.kind).sort(), ["file", "file", "package"]);
    const byId = await api.call("GET", `/api/repos/${repoId}/findings?scan=${scanId}`);
    assert.deepEqual(findingsResponse.parse(await byId.json()).findings, list.findings);

    const s = secret();
    const detail = findingResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings/${s.fingerprint}`)).json(),
    );
    assert.deepEqual(detail.finding.evidence, { redactedMatch: "apiKey = REDACTED" });
    assert.ok(detail.finding.excerpt !== null);
    assert.ok(detail.finding.excerpt.text.includes("[REDACTED:generic-api-key]"));
    assert.ok(!detail.finding.excerpt.text.includes("not-a-real-key"));
    assert.deepEqual(detail.finding.history, [
      { scanId, at: list.scan.finishedAt, observed: true },
    ]);
    assert.deepEqual(detail.finding.unit.fingerprints, [s.fingerprint]);
    const w = workflow();
    const flow = findingResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings/${w.fingerprint}`)).json(),
    );
    assert.equal(
      "docsUrl" in flow.finding.evidence && flow.finding.evidence.docsUrl,
      "https://docs.zizmor.sh/audits/#template-injection",
    );
    const missing = await api.call("GET", `/api/repos/${repoId}/findings/${"0".repeat(64)}`);
    assert.equal(await errorCode(missing), "not_found");
    const badQuery = await api.call("GET", `/api/repos/${repoId}/findings?scan=first`);
    assert.equal(await errorCode(badQuery), "invalid_request");
  });

  test("ignores: validated, created per finding, shown as ignored, removed again", async () => {
    const { repoId } = await scanned();
    const p = pkg();
    const path = `/api/repos/${repoId}/ignores`;
    const noComment = await api.call("POST", path, {
      ...IGNORE,
      fingerprints: [p.fingerprint],
      reason: "false_positive",
    });
    const body = await json<{ error: { code: string; details: { path: string }[] } }>(noComment);
    assert.equal(body.error.code, "invalid_request");
    assert.deepEqual(
      body.error.details.map((d) => d.path),
      ["comment"],
    );
    const past = await api.call("POST", path, {
      ...IGNORE,
      fingerprints: [p.fingerprint],
      expiry: { kind: "date", date: "2020-01-01" },
    });
    assert.equal(await errorCode(past), "invalid_request");
    const stranger = await api.call("POST", path, { ...IGNORE, fingerprints: ["a".repeat(64)] });
    assert.equal(await errorCode(stranger), "invalid_request");
    const fromAi = await api.call("POST", path, {
      ...IGNORE,
      fingerprints: [p.fingerprint],
      fromAiSuggestion: true,
    });
    assert.equal(await errorCode(fromAi), "invalid_state");

    const made = await api.call("POST", path, { ...IGNORE, fingerprints: [p.fingerprint] });
    assert.equal(made.status, 201);
    const { ignores } = createIgnoresResponse.parse(await made.json());
    assert.equal(ignores.length, 1);
    assert.equal(ignores[0]?.active, true);
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.equal(list.counts.ignored, 1);
    assert.equal(list.findings.find((f) => f.fingerprint === p.fingerprint)?.triage, "ignored");
    const id = ignores[0]?.id ?? "";
    assert.equal((await api.call("DELETE", `${path}/${id}`)).status, 204);
    assert.equal(await errorCode(await api.call("DELETE", `${path}/${id}`)), "not_found");
  });

  test("resolutions only for findings no longer seen; the baseline is any finished scan", async () => {
    const { repoId, scanId } = await scanned();
    const p = pkg();
    const path = `/api/repos/${repoId}/resolutions`;
    const open = await api.call("POST", path, { fingerprints: [p.fingerprint] });
    assert.equal(await errorCode(open), "invalid_state");
    api.lanes.osv = [];
    const second = await scanAndWait(api, repoId);
    const made = await api.call("POST", path, { fingerprints: [p.fingerprint] });
    assert.equal(made.status, 201);
    assert.deepEqual(await made.json(), { resolved: [p.fingerprint] });
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.equal(list.findings.find((f) => f.fingerprint === p.fingerprint)?.lifecycle, "resolved");
    assert.equal((await api.call("DELETE", `${path}/${p.fingerprint}`)).status, 204);

    const put = await api.call("PUT", `/api/repos/${repoId}/baseline`, { scanId: second });
    const { baseline } = baselineResponse.parse(await put.json());
    assert.deepEqual([baseline.scanId, baseline.isFirstScan], [second, false]);
    const first = await api.call("PUT", `/api/repos/${repoId}/baseline`, { scanId });
    assert.equal(baselineResponse.parse(await first.json()).baseline.isFirstScan, true);
    const unknown = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    const none = await api.call("PUT", `/api/repos/${repoId}/baseline`, { scanId: unknown });
    assert.equal(await errorCode(none), "not_found");

    const stats = statsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/stats`)).json(),
    );
    assert.deepEqual(
      stats.points.map((x) => x.open.total),
      [3, 2],
    );
  });

  test("a secret's lines are replaced again at read time, whatever the scan stored", async () => {
    const { repoId, scanId } = await scanned();
    const s = secret();
    const raw = "const apiKey = 'raw-planted-value';";
    await api.s.store.scans.update(repoId, scanId, (scan) => ({
      ...scan,
      excerpts: {
        ...scan.excerpts,
        [s.fingerprint]: { ranges: [{ startLine: 1, endLine: 4, text: `a\nb\n${raw}\nd` }] },
      },
    }));
    const detail = findingResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings/${s.fingerprint}`)).json(),
    );
    assert.equal(detail.finding.excerpt?.text, "a\nb\n[REDACTED:generic-api-key]\nd");
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    const unit = list.units.find((u) => u.key === "file:src/config.ts")?.unitId ?? "";
    const prompt = await (await api.call("GET", `/api/repos/${repoId}/prompts/${unit}`)).text();
    assert.ok(!prompt.includes("raw-planted-value"));
  });

  test("an AI suggestion that isn't there can't be dismissed", async () => {
    const { repoId } = await scanned();
    const s = secret();
    const res = await api.call(
      "POST",
      `/api/repos/${repoId}/findings/${s.fingerprint}/dismiss-suggestion`,
      {},
    );
    assert.equal(await errorCode(res), "invalid_state");
  });
});

describe("prompts and export", () => {
  test("a unit's prompt, a batch of all units, and refusals for unknown units", async () => {
    const { repoId } = await scanned();
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    const file = list.units.find((u) => u.key === "file:src/config.ts");
    assert.ok(file !== undefined);
    const prompt = promptResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/prompts/${file.unitId}`)).json(),
    );
    assert.ok(prompt.markdown.startsWith("# patchit fix: Fix `src/config.ts`"));
    assert.ok(prompt.markdown.includes("[REDACTED:generic-api-key]"));
    assert.ok(!prompt.markdown.includes("not-a-real-key"));
    const batch = batchPromptResponse.parse(
      await (await api.call("POST", `/api/repos/${repoId}/prompts/batch`, { all: true })).json(),
    );
    assert.equal(batch.unitCount, 3);
    const unknown = await api.call("GET", `/api/repos/${repoId}/prompts/${"0".repeat(16)}`);
    assert.equal(await errorCode(unknown), "not_found");
    const badBatch = await api.call("POST", `/api/repos/${repoId}/prompts/batch`, {
      unitIds: ["0".repeat(16)],
    });
    assert.equal(await errorCode(badBatch), "invalid_request");
    const allFalse = await api.call("POST", `/api/repos/${repoId}/prompts/batch`, { all: false });
    assert.equal(await errorCode(allFalse), "invalid_request");
  });

  test("JSON and SARIF exports download with their names and types", async () => {
    const { repoId } = await scanned();
    const date = new Date().toISOString().slice(0, 10);
    const asJson = await api.call("GET", `/api/repos/${repoId}/export?format=json&scan=latest`);
    assert.equal(asJson.status, 200);
    assert.equal(asJson.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(
      asJson.headers.get("content-disposition"),
      `attachment; filename="patchit-project-${date}.json"`,
    );
    const exported = await json<{ schema: string; findings: unknown[] }>(asJson);
    assert.equal(exported.schema, "patchit-findings/1");
    assert.equal(exported.findings.length, 3);
    const sarif = await api.call("GET", `/api/repos/${repoId}/export?format=sarif&scan=latest`);
    assert.equal(sarif.headers.get("content-type"), "application/sarif+json; charset=utf-8");
    assert.ok(sarif.headers.get("content-disposition")?.endsWith(`${date}.sarif"`));
    assert.equal((await json<{ version: string }>(sarif)).version, "2.1.0");
    const bad = await api.call("GET", `/api/repos/${repoId}/export?format=csv&scan=latest`);
    assert.equal(await errorCode(bad), "invalid_request");
    const twice = await api.call("GET", `/api/repos/${repoId}/export?format=json&format=sarif`);
    assert.equal(await errorCode(twice), "invalid_request");
  });
});
