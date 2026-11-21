import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../test/fixtures/ai/betterleaks.ts";
import {
  anthropicMessage,
  completion,
  fakeProvider,
  validReply,
} from "../../test/fixtures/ai/providers.ts";
import { harness } from "../../test/fixtures/ai/service.ts";
import {
  aiSettings,
  COMPATIBLE_KEY,
  COMPATIBLE_URL,
  consentFor,
  scenario,
} from "../../test/fixtures/ai/units.ts";
import { withdrawConsents } from "./consent.ts";

const ANTHROPIC = "https://api.anthropic.com";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/";
let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

describe("asking once", () => {
  test("nothing is sent before the OK; the preview says one is needed", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const h = await harness({ fake, redact: scanner.redact, settings: aiSettings() });
    const preview = await h.service.preview(scenario().packageInput);
    assert.equal(preview.ok && preview.value.consentNeeded, true);
    const result = await h.service.explain(scenario().packageInput, null, { regenerate: false });
    assert.equal(!result.ok && result.code, "consent_required");
    assert.equal(fake.seen.length, 0);
  });

  test("granted for the current key, then sends", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const h = await harness({ fake, redact: scanner.redact, settings: aiSettings() });
    const granted = await h.service.grant({
      provider: "anthropic",
      baseUrl: ANTHROPIC,
      trainsOnInput: false,
    });
    assert.deepEqual(granted, {
      ok: true,
      value: [{ ...consentFor("anthropic", ANTHROPIC), grantedAt: "2026-11-21T05:00:00.000Z" }],
    });
    h.settings = { ...h.settings, consents: granted.ok ? granted.value : [] };
    const again = await h.service.grant({
      provider: "anthropic",
      baseUrl: ANTHROPIC,
      trainsOnInput: false,
    });
    assert.equal(again.ok && again.value.length, 1);
    const preview = await h.service.preview(scenario().packageInput);
    assert.equal(preview.ok && preview.value.consentNeeded, false);
    const result = await h.service.explain(scenario().packageInput, null, { regenerate: false });
    assert.equal(result.ok && result.value.record.state, "current");
  });

  test("a changed compatible URL needs a new OK, and an old OK can't be granted for it", async () => {
    const other = "https://other.example.test/v1/";
    const fake = fakeProvider([completion(validReply(["f1"]))], { compatibleBaseUrl: other });
    const settings = aiSettings({
      provider: "openai-compatible",
      model: "local-model",
      baseUrl: COMPATIBLE_URL,
      consents: [consentFor("openai-compatible", COMPATIBLE_URL, true)],
    });
    const h = await harness({ fake, redact: scanner.redact, settings });
    await h.keys.set("openai-compatible", COMPATIBLE_KEY, { baseUrl: other });
    h.settings = { ...settings, baseUrl: other };
    const preview = await h.service.preview(scenario().fileInput);
    assert.equal(preview.ok && preview.value.consentNeeded, true);
    assert.equal(preview.ok && preview.value.baseUrl, other);
    const stale = await h.service.grant({
      provider: "openai-compatible",
      baseUrl: COMPATIBLE_URL,
      trainsOnInput: true,
    });
    assert.equal(!stale.ok && stale.code, "consent_mismatch");
    const result = await h.service.explain(scenario().fileInput, null, { regenerate: false });
    assert.equal(!result.ok && result.code, "consent_required");
    assert.equal(fake.seen.length, 0);
  });

  test("changing the Gemini tier asks again", async () => {
    const fake = fakeProvider([]);
    const settings = aiSettings({
      provider: "gemini",
      model: "gemini-4-hydrogen",
      geminiTier: "free",
      consents: [consentFor("gemini", GEMINI, true)],
    });
    const h = await harness({ fake, redact: scanner.redact, settings });
    const free = await h.service.preview(scenario().packageInput);
    assert.equal(free.ok && free.value.consentNeeded, false);
    h.settings = { ...settings, geminiTier: "paid" };
    const paid = await h.service.preview(scenario().packageInput);
    assert.equal(paid.ok && paid.value.consentNeeded, true);
    assert.equal(paid.ok && paid.value.trainsOnInput, false);
  });

  test("withdrawn, it asks again before any send", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const settings = aiSettings({ consents: [consentFor("anthropic", ANTHROPIC)] });
    const h = await harness({ fake, redact: scanner.redact, settings });
    h.settings = { ...settings, consents: withdrawConsents() };
    const result = await h.service.explain(scenario().packageInput, null, { regenerate: false });
    assert.equal(!result.ok && result.code, "consent_required");
    assert.equal(fake.seen.length, 0);
  });

  test("the send itself refuses without the OK, whoever calls it", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const h = await harness({ fake, redact: scanner.redact, settings: aiSettings() });
    const ready = await h.service.ready();
    assert.ok(ready.ok);
    assert.equal(ready.value.consented, false);
    const prepared = await h.service.prepare(scenario().packageInput, ready.value);
    assert.ok(prepared.ok);
    const outcome = await h.service.send(prepared.value, ready.value);
    assert.equal(outcome.kind, "failed");
    assert.equal(fake.seen.length, 0);
  });
});
