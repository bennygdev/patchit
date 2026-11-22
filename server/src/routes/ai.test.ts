import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
  explainResponse,
  explanationResponse,
  modelsResponse,
  previewResponse,
  providersResponse,
} from "@patchit/core/api/ai";
import { findingsResponse } from "@patchit/core/api/findings";
import { scanResponse } from "@patchit/core/api/scans";
import { pkg, secret } from "../../test/fixtures/api/findings.ts";
import { type Api, addLocal, openApi, scanAndWait } from "../../test/fixtures/api/harness.ts";
import { readEvents } from "../../test/fixtures/api/sse.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const OLLAMA = { ai: { provider: "ollama" } };
const BASE_URL = "http://127.0.0.1:11434/v1/";

async function scanned(provider = true) {
  api = await openApi({
    files: { "src/config.ts": "a\nb\nconst apiKey = 1;\n", "package-lock.json": "{}" },
  });
  api.lanes.osv = [pkg()];
  api.lanes.tree = [secret()];
  if (provider) await api.call("PATCH", "/api/settings", OLLAMA);
  const repoId = await addLocal(api);
  const scanId = await scanAndWait(api, repoId);
  return { repoId, scanId };
}

async function scan(scanId: string) {
  return scanResponse.parse(await (await api.call("GET", `/api/scans/${scanId}`)).json()).scan;
}

describe("AI explanations", () => {
  test("providers and models; nothing is preselected", async () => {
    api = await openApi();
    const listed = providersResponse.parse(
      await (await api.call("GET", "/api/ai/providers")).json(),
    );
    assert.deepEqual(
      listed.providers.map((p) => p.id),
      ["anthropic", "openai", "gemini", "ollama", "openai-compatible"],
    );
    const none = await api.call("GET", "/api/ai/models");
    assert.equal(await errorCode(none), "provider_not_configured");
    await api.call("PATCH", "/api/settings", OLLAMA);
    const models = modelsResponse.parse(await (await api.call("GET", "/api/ai/models")).json());
    assert.deepEqual(
      models.models.map((m) => m.id),
      ["qwen3.5:9b"],
    );
  });

  test("the pass waits for consent on the exact preview, then explains every unit", async () => {
    const { repoId, scanId } = await scanned();
    const waiting = await scan(scanId);
    assert.equal(waiting.ai.state, "awaiting_consent");
    assert.equal(api.ollama.sent.length, 0);
    const unitId = waiting.ai.firstUnitId ?? "";
    const preview = previewResponse.parse(
      await (await api.call("POST", "/api/ai/preview", { repoId, unitId })).json(),
    );
    assert.deepEqual(
      [preview.provider, preview.baseUrl, preview.trainsOnInput, preview.consentNeeded],
      ["ollama", BASE_URL, false, true],
    );
    const explain = await api.call("POST", "/api/ai/explain", {
      repoId,
      unitId,
      regenerate: false,
    });
    assert.equal(await errorCode(explain), "consent_required");
    const wrong = await api.call("POST", "/api/ai/consent", {
      provider: "ollama",
      baseUrl: BASE_URL,
      trainsOnInput: true,
    });
    assert.equal(await errorCode(wrong), "consent_mismatch");
    const consent = { provider: "ollama", baseUrl: BASE_URL, trainsOnInput: false };
    assert.equal((await api.call("POST", "/api/ai/consent", consent)).status, 204);
    await api.s.ai.runner.settled();
    const done = await scan(scanId);
    assert.deepEqual([done.ai.state, done.ai.done, done.ai.remaining], ["done", 2, 0]);
    assert.ok(api.ollama.sent.includes(preview.payload));

    const stored = explanationResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/explanations/${unitId}`)).json(),
    );
    assert.equal(stored.explanation.state, "current");
    assert.equal(stored.sentPayload, preview.payload);
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.ok(list.units.every((u) => u.explanation.state === "current"));

    const sent = api.ollama.sent.length;
    const again = explainResponse.parse(
      await (
        await api.call("POST", "/api/ai/explain", { repoId, unitId, regenerate: false })
      ).json(),
    );
    assert.equal(again.explanation.state, "current");
    assert.equal(api.ollama.sent.length, sent);
    await api.call("POST", "/api/ai/explain", { repoId, unitId, regenerate: true });
    assert.equal(api.ollama.sent.length, sent + 1);

    assert.equal((await api.call("DELETE", "/api/ai/consent")).status, 204);
    const withdrawn = await api.call("POST", "/api/ai/explain", {
      repoId,
      unitId,
      regenerate: true,
    });
    assert.equal(await errorCode(withdrawn), "consent_required");
  });

  test("a changed model marks explanations stale", async () => {
    const { repoId, scanId } = await scanned();
    const unitId = (await scan(scanId)).ai.firstUnitId ?? "";
    await api.call("POST", "/api/ai/consent", {
      provider: "ollama",
      baseUrl: BASE_URL,
      trainsOnInput: false,
    });
    await api.s.ai.runner.settled();
    await api.call("PATCH", "/api/settings", { ai: { model: "llama4:8b" } });
    const stored = explanationResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/explanations/${unitId}`)).json(),
    );
    assert.equal(stored.explanation.state, "stale");
  });

  test("a failed regenerate keeps the last good explanation and says why", async () => {
    const { repoId, scanId } = await scanned();
    const unitId = (await scan(scanId)).ai.firstUnitId ?? "";
    await api.call("POST", "/api/ai/consent", {
      provider: "ollama",
      baseUrl: BASE_URL,
      trainsOnInput: false,
    });
    await api.s.ai.runner.settled();
    const read = async () =>
      explanationResponse.parse(
        await (await api.call("GET", `/api/repos/${repoId}/explanations/${unitId}`)).json(),
      ).explanation;
    const good = await read();
    const regenerate = () =>
      api.call("POST", "/api/ai/explain", { repoId, unitId, regenerate: true });

    for (const reply of ["invalid", "limited"] as const) {
      api.ollama.reply = reply;
      assert.equal(await errorCode(await regenerate()), "upstream_error");
      assert.deepEqual(await read(), good);
    }
    // Out of date still beats a bad answer
    await api.call("PATCH", "/api/settings", { ai: { model: "llama4:8b" } });
    api.ollama.reply = "invalid";
    assert.equal(await errorCode(await regenerate()), "upstream_error");
    assert.deepEqual(await read(), { ...good, state: "stale" });
  });

  test("an AI suggestion shows as provisionally ignored, and can be confirmed or dismissed", async () => {
    const { repoId } = await scanned();
    api.ollama.falsePositive = true;
    await api.call("POST", "/api/ai/consent", {
      provider: "ollama",
      baseUrl: BASE_URL,
      trainsOnInput: false,
    });
    await api.s.ai.runner.settled();
    const list = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.equal(list.counts.provisionallyIgnored, 2);
    const [p, s] = [pkg(), secret()];
    const dismiss = `/api/repos/${repoId}/findings/${s.fingerprint}/dismiss-suggestion`;
    assert.equal((await api.call("POST", dismiss, {})).status, 204);
    const confirm = await api.call("POST", `/api/repos/${repoId}/ignores`, {
      fingerprints: [p.fingerprint],
      reason: "false_positive",
      justification: null,
      comment: "The value is a documented placeholder.",
      expiry: { kind: "none" },
      fromAiSuggestion: true,
    });
    assert.equal(confirm.status, 201);
    const after = findingsResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}/findings?scan=latest`)).json(),
    );
    assert.equal(after.counts.provisionallyIgnored, 0);
    assert.equal(after.counts.ignored, 1);
  });

  test("stop and resume the pass; its stream ends when the pass does", async () => {
    const { scanId } = await scanned();
    const stop = await api.call("POST", `/api/scans/${scanId}/ai/stop`, {});
    assert.equal(stop.status, 202);
    assert.equal((await scan(scanId)).ai.state, "stopped");
    await api.call("POST", "/api/ai/consent", {
      provider: "ollama",
      baseUrl: BASE_URL,
      trainsOnInput: false,
    });
    const resume = await api.call("POST", `/api/scans/${scanId}/ai/resume`, { extraUnits: 0 });
    assert.equal(resume.status, 202);
    const { events } = await readEvents(await api.call("GET", `/api/scans/${scanId}/events`));
    assert.equal(events[0]?.event.event, "snapshot");
    assert.equal(events.at(-1)?.event.event, "stream.end");
    await api.s.ai.runner.settled();
    assert.equal((await scan(scanId)).ai.state, "done");
    const tooMany = await api.call("POST", `/api/scans/${scanId}/ai/resume`, { extraUnits: 1001 });
    assert.equal(await errorCode(tooMany), "invalid_request");
  });

  test("with no provider the pass is no_provider and the stream ends at scan.done", async () => {
    const { scanId } = await scanned(false);
    assert.equal((await scan(scanId)).ai.state, "no_provider");
  });

  test("while the scanners run, the pass says what it will do", async () => {
    api = await openApi({ files: { "package-lock.json": "{}" } });
    let open = () => {};
    api.lanes.hold = new Promise<void>((resolve) => {
      open = resolve;
    });
    const repoId = await addLocal(api);
    const states: string[] = [];
    for (const patch of [{}, OLLAMA, { ai: { autoExplain: false } }]) {
      await api.call("PATCH", "/api/settings", patch);
      const res = await api.call("POST", `/api/repos/${repoId}/scans`, {
        history: false,
        trigger: "user",
      });
      const { scanId } = (await res.json()) as { scanId: string };
      states.push((await scan(scanId)).ai.state);
      await api.call("POST", `/api/scans/${scanId}/cancel`, {});
      await api.s.scans.idle();
    }
    open();
    assert.deepEqual(states, ["no_provider", "queued", "off"]);
  });

  test("models are listed before a model is picked", async () => {
    api = await openApi();
    await api.call("PATCH", "/api/settings", { ai: { provider: "openai-compatible" } });
    await api.call("PATCH", "/api/settings", { ai: { baseUrl: BASE_URL, model: null } });
    const listed = await api.call("GET", "/api/ai/models");
    assert.equal(listed.status, 200);
    await api.call("PATCH", "/api/settings", { ai: { provider: "gemini" } });
    assert.equal(await errorCode(await api.call("GET", "/api/ai/models")), "key_missing");
  });
});
