import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../test/fixtures/ai/betterleaks.ts";
import {
  anthropicMessage,
  anthropicRefusal,
  fakeProvider,
  json,
  validReply,
} from "../../test/fixtures/ai/providers.ts";
import { harness } from "../../test/fixtures/ai/service.ts";
import { ANTHROPIC_KEY, aiSettings, consentFor, scenario } from "../../test/fixtures/ai/units.ts";
import { previewResponse, providersResponse } from "../api/ai.ts";
import { providerList } from "./config.ts";
import { GEMINI_FREE_NOTICE } from "./notices.ts";
import { mayBeSuggested, PROVIDERS } from "./providers.ts";

const ANTHROPIC = "https://api.anthropic.com";
let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

describe("providers and models", () => {
  test("the provider list fits the API schema; only some providers suggest a model", () => {
    const list = providerList(aiSettings({ provider: null, model: null }), "npx");
    assert.equal(providersResponse.safeParse({ providers: list }).success, true);
    const suggested = Object.fromEntries(list.map((p) => [p.id, p.suggestedModel]));
    assert.deepEqual(suggested, {
      anthropic: "claude-haiku-5-5",
      openai: "gpt-6-luna",
      gemini: null,
      ollama: "qwen3.5:9b",
      "openai-compatible": null,
    });
    const ollama = list.find((p) => p.id === "ollama");
    assert.deepEqual(
      [ollama?.keyName, ollama?.needsKey, ollama?.termsUrl, ollama?.baseUrl],
      [null, false, null, "http://127.0.0.1:11434/v1/"],
    );
    const docker = providerList(aiSettings(), "docker").find((p) => p.id === "ollama");
    assert.equal(docker?.baseUrl, "http://host.docker.internal:11434/v1/");
    assert.equal(list.find((p) => p.id === "gemini")?.trainsOnInput, "user_choice");
  });

  test("never suggests gated cyber programmes or premium tiers", () => {
    for (const spec of Object.values(PROVIDERS)) {
      if (spec.suggestedModel !== null) assert.equal(mayBeSuggested(spec.suggestedModel), true);
    }
    for (const model of ["claude-mythos-5-2", "GPT-Daybreak-Blue", "claude-fable-5-2"]) {
      assert.equal(mayBeSuggested(model), false, model);
    }
  });

  test("Gemini's free-tier notice warns about training, reviewers, age and the EEA", () => {
    const gemini = providerList(aiSettings({ geminiTier: "free" }), "npx").find(
      (p) => p.id === "gemini",
    );
    assert.equal(gemini?.notice, GEMINI_FREE_NOTICE);
    for (const words of [/improve its products/, /people may read it/, /18 or older/, /EEA/]) {
      assert.match(GEMINI_FREE_NOTICE, words);
    }
    const paid = providerList(aiSettings({ geminiTier: "paid" }), "npx").find(
      (p) => p.id === "gemini",
    );
    assert.doesNotMatch(paid?.notice ?? "", /people may read it/);
  });

  test("nothing is preselected: with no provider, nothing can be sent or listed", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const settings = aiSettings({ provider: null, model: null });
    const h = await harness({ fake, redact: scanner.redact, settings });
    const input = scenario().packageInput;
    for (const result of [
      await h.service.preview(input),
      await h.service.explain(input, null, { regenerate: true }),
      await h.service.models(),
    ]) {
      assert.equal(!result.ok && result.code, "provider_not_configured");
    }
    assert.equal(fake.seen.length, 0);
  });

  test("a missing key is key_missing, before anything is sent", async () => {
    const fake = fakeProvider([]);
    const settings = aiSettings({ consents: [consentFor("anthropic", ANTHROPIC)] });
    const h = await harness({ fake, redact: scanner.redact, settings, env: {} });
    const result = await h.service.explain(scenario().packageInput, null, { regenerate: false });
    assert.equal(!result.ok && result.code, "key_missing");
    assert.equal(fake.seen.length, 0);
  });
});

describe("explain and preview", () => {
  test("the preview fits the API schema and names provider, model, URL and terms", async () => {
    const h = await harness({
      fake: fakeProvider([]),
      redact: scanner.redact,
      settings: aiSettings(),
    });
    const preview = await h.service.preview(scenario().fileInput);
    assert.ok(preview.ok);
    assert.equal(previewResponse.safeParse(preview.value).success, true);
    assert.deepEqual(
      [
        preview.value.provider,
        preview.value.model,
        preview.value.baseUrl,
        preview.value.trainsOnInput,
      ],
      ["anthropic", "claude-haiku-5-5", ANTHROPIC, false],
    );
  });

  test("unchanged inputs aren't sent twice; Regenerate sends again", async () => {
    const fake = fakeProvider([
      anthropicMessage(validReply(["f1"])),
      anthropicMessage(validReply(["f1"])),
    ]);
    const settings = aiSettings({ consents: [consentFor("anthropic", ANTHROPIC)] });
    const h = await harness({ fake, redact: scanner.redact, settings });
    const input = scenario().packageInput;
    const first = await h.service.explain(input, null, { regenerate: false });
    assert.ok(first.ok && first.value.called);
    const second = await h.service.explain(input, first.value.record, { regenerate: false });
    assert.ok(second.ok);
    assert.equal(second.value.called, false);
    assert.equal(second.value.record, first.value.record);
    const third = await h.service.explain(input, first.value.record, { regenerate: true });
    assert.ok(third.ok && third.value.called);
    assert.equal(fake.seen.length, 2);
  });

  test("a rate-limited Explain says to try again, since no pass will", async () => {
    const limited = json(429, { type: "error", error: { type: "rate_limit_error", message: "x" } });
    const fake = fakeProvider([limited]);
    const settings = aiSettings({ consents: [consentFor("anthropic", ANTHROPIC)] });
    const h = await harness({ fake, redact: scanner.redact, settings });
    const result = await h.service.explain(scenario().packageInput, null, { regenerate: false });
    assert.ok(!result.ok);
    assert.equal(result.message, "The provider is limiting requests. Try again in a minute.");
  });

  test("the key is never in a result, a record or a log line", async () => {
    const logged: unknown[] = [];
    const spies = ["log", "info", "warn", "error", "debug"] as const;
    const originals = spies.map((name) => console[name]);
    for (const name of spies) console[name] = (...args: unknown[]) => void logged.push(args);
    const results: unknown[] = [];
    try {
      const answers = [
        json(401, {
          type: "error",
          error: { type: "authentication_error", message: ANTHROPIC_KEY },
        }),
        json(500, { error: { message: `bad key ${ANTHROPIC_KEY}` } }),
        json(429, { error: { message: ANTHROPIC_KEY } }, { "retry-after": "3" }),
        () => {
          throw new TypeError(`connect failed for ${ANTHROPIC_KEY}`);
        },
        anthropicRefusal("cyber"),
        anthropicMessage(`not json ${ANTHROPIC_KEY}`),
        anthropicMessage(`still not json ${ANTHROPIC_KEY}`),
        json(200, { data: [{ id: ANTHROPIC_KEY.replaceAll("-", " ") }], has_more: false }),
      ];
      const fake = fakeProvider(answers);
      const settings = aiSettings({ consents: [consentFor("anthropic", ANTHROPIC)] });
      const h = await harness({ fake, redact: scanner.redact, settings });
      for (let i = 0; i < 6; i++) {
        results.push(await h.service.explain(scenario().packageInput, null, { regenerate: true }));
      }
      results.push(await h.service.models());
      results.push(await h.service.preview(scenario().fileInput));
    } finally {
      spies.forEach((name, i) => {
        const original = originals[i];
        if (original !== undefined) console[name] = original;
      });
    }
    const text = JSON.stringify(results);
    assert.equal(text.includes(ANTHROPIC_KEY), false);
    assert.deepEqual(logged, []);
  });
});
