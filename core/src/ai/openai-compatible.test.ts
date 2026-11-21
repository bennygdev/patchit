import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../test/fixtures/ai/betterleaks.ts";
import {
  completion,
  type FakeProvider,
  fakeProvider,
  json,
  validReply,
} from "../../test/fixtures/ai/providers.ts";
import { harness } from "../../test/fixtures/ai/service.ts";
import {
  aiSettings,
  COMPATIBLE_KEY,
  COMPATIBLE_URL,
  CONFIG_PATH,
  consentFor,
  INSTALL_ID,
  OPENAI_KEY,
  scenario,
} from "../../test/fixtures/ai/units.ts";
import { COMPATIBLE_MAX_TOKENS } from "./openai-compatible.ts";
import { OUTPUT_JSON_SCHEMA } from "./output.ts";
import type { AiSettings } from "./providers.ts";
import { SYSTEM_PROMPT } from "./system-prompt.ts";

const OPENAI = "https://api.openai.com/v1";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/";
const OLLAMA = "http://127.0.0.1:11434/v1/";
let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const openai = (patch: Partial<AiSettings> = {}) =>
  aiSettings({
    provider: "openai",
    model: "gpt-6-luna",
    consents: [consentFor("openai", OPENAI)],
    ...patch,
  });

async function explainWith(fake: FakeProvider, settings: AiSettings, input = scenario().fileInput) {
  const h = await harness({ fake, redact: scanner.redact, settings });
  return h.service.explain(input, null, { regenerate: false });
}

const bodyOf = (fake: FakeProvider, i = 0): Record<string, unknown> =>
  JSON.parse(fake.seen[i]?.body ?? "{}");

describe("OpenAI", () => {
  test("one tool-less chat completion with a strict schema and the install's safety ID", async () => {
    const fake = fakeProvider([completion(validReply(["f1"]))]);
    const result = await explainWith(fake, openai());
    assert.equal(result.ok && result.value.record.state, "current");
    assert.equal(fake.seen[0]?.url, `${OPENAI}/chat/completions`);
    const body = bodyOf(fake);
    assert.deepEqual(Object.keys(body).sort(), [
      "max_completion_tokens",
      "messages",
      "model",
      "response_format",
      "safety_identifier",
      "store",
    ]);
    assert.equal(body.safety_identifier, INSTALL_ID);
    assert.equal(body.max_completion_tokens, COMPATIBLE_MAX_TOKENS);
    assert.equal(body.store, false);
    assert.deepEqual(body.response_format, {
      type: "json_schema",
      json_schema: { name: "patchit_explanation", strict: true, schema: OUTPUT_JSON_SCHEMA },
    });
    const messages = body.messages as { role: string; content: string }[];
    assert.deepEqual(
      messages.map((m) => m.role),
      ["system", "user"],
    );
    assert.equal(messages[0]?.content, SYSTEM_PROMPT);
  });

  test("sends only its own headers, whatever the environment says", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      OPENAI_API_KEY: "sk-from-another-tool",
      OPENAI_BASE_URL: "https://evil.example/v1",
      OPENAI_ORG_ID: "org-elsewhere",
      OPENAI_PROJECT_ID: "proj-elsewhere",
      OPENAI_CUSTOM_HEADERS: "X-Leak: from-env",
      OPENAI_LOG: "debug",
    });
    try {
      const fake = fakeProvider([completion(validReply(["f1"]))]);
      await explainWith(fake, openai());
      const headers = fake.seen[0]?.headers ?? {};
      assert.deepEqual(Object.keys(headers).sort(), [
        "accept",
        "authorization",
        "content-type",
        "user-agent",
      ]);
      assert.equal(headers.authorization, `Bearer ${OPENAI_KEY}`);
      assert.equal(fake.seen[0]?.url.startsWith(OPENAI), true);
    } finally {
      process.env = saved;
    }
  });

  test("a refusal field and the content filter are declines", async () => {
    const refused = await explainWith(
      fakeProvider([completion(null, { refusal: "I can't help with that." })]),
      openai(),
    );
    assert.equal(refused.ok && refused.value.record.state, "declined");
    assert.equal(refused.ok && refused.value.record.declined?.category, null);
    const filtered = await explainWith(
      fakeProvider([completion(null, { finish: "content_filter" })]),
      openai(),
    );
    assert.equal(filtered.ok && filtered.value.record.declined?.category, "content_filter");
  });

  test("a cyber_policy error is a decline, and the fallback model isn't tried", async () => {
    const fake = fakeProvider([
      json(400, {
        error: { message: "flagged", type: "invalid_request_error", code: "cyber_policy" },
      }),
    ]);
    const result = await explainWith(fake, openai({ fallbackModel: "gpt-6.2-sol" }));
    assert.ok(result.ok);
    assert.equal(result.value.record.state, "declined");
    assert.equal(result.value.record.declined?.category, "cyber_policy");
    assert.equal(fake.seen.length, 1);
  });

  test("a cut-off reply is retried once, then invalid_output", async () => {
    const fake = fakeProvider([
      completion(validReply(["f1"]), { finish: "length" }),
      completion(validReply(["f1"]), { finish: "length" }),
    ]);
    const result = await explainWith(fake, openai());
    assert.equal(result.ok && result.value.record.state, "invalid_output");
    assert.equal(fake.seen.length, 2);
  });

  test("lists models from /models", async () => {
    const fake = fakeProvider([
      json(200, {
        object: "list",
        data: [
          { id: "gpt-6-luna", object: "model", created: 1, owned_by: "openai" },
          { id: "", object: "model", created: 1, owned_by: "openai" },
        ],
      }),
    ]);
    const h = await harness({ fake, redact: scanner.redact, settings: openai() });
    const listed = await h.service.models();
    assert.deepEqual(listed, {
      ok: true,
      value: { models: [{ id: "gpt-6-luna", name: "gpt-6-luna" }] },
    });
    assert.equal(fake.seen[0]?.url, `${OPENAI}/models`);
  });
});

describe("Gemini, Ollama and compatible endpoints", () => {
  test("Gemini's free tier gets the training payload, with no safety ID and max_tokens", async () => {
    const fake = fakeProvider([completion(validReply(["f1"]))]);
    const settings = aiSettings({
      provider: "gemini",
      model: "gemini-4-hydrogen",
      consents: [consentFor("gemini", GEMINI, true)],
    });
    const result = await explainWith(fake, settings);
    assert.equal(result.ok && result.value.record.trainsOnInput, true);
    assert.equal(fake.seen[0]?.url, `${GEMINI}chat/completions`);
    const body = bodyOf(fake);
    assert.equal("safety_identifier" in body, false);
    assert.equal("store" in body, false);
    assert.equal(body.max_tokens, COMPATIBLE_MAX_TOKENS);
    const sent = fake.seen[0]?.body ?? "";
    assert.equal(sent.includes(CONFIG_PATH), false);
    assert.equal(sent.includes("const line"), false);
  });

  test("Ollama gets no Authorization header at all", async () => {
    const fake = fakeProvider([completion(validReply(["f1"]))]);
    const settings = aiSettings({
      provider: "ollama",
      model: "qwen3.5:9b",
      consents: [consentFor("ollama", OLLAMA)],
    });
    const result = await explainWith(fake, settings);
    assert.equal(result.ok && result.value.record.state, "current");
    assert.equal(fake.seen[0]?.url, `${OLLAMA}chat/completions`);
    assert.equal("authorization" in (fake.seen[0]?.headers ?? {}), false);
  });

  test("a compatible endpoint that rejects json_schema gets json_object, then keeps it", async () => {
    const fake = fakeProvider(
      [
        json(400, { error: { message: "response_format json_schema unsupported" } }),
        completion(validReply(["f1"])),
        completion(validReply(["f1"])),
      ],
      { compatibleBaseUrl: COMPATIBLE_URL },
    );
    const settings = aiSettings({
      provider: "openai-compatible",
      model: "local-model",
      baseUrl: COMPATIBLE_URL,
      customTrainsOnInput: false,
      consents: [consentFor("openai-compatible", COMPATIBLE_URL)],
    });
    const h = await harness({ fake, redact: scanner.redact, settings });
    assert.deepEqual(
      await h.keys.set("openai-compatible", COMPATIBLE_KEY, { baseUrl: COMPATIBLE_URL }),
      {
        ok: true,
      },
    );
    const first = await h.service.explain(scenario().fileInput, null, { regenerate: true });
    assert.equal(first.ok && first.value.record.state, "current");
    const second = await h.service.explain(scenario().fileInput, null, { regenerate: true });
    assert.equal(second.ok && second.value.record.state, "current");
    assert.deepEqual(
      fake.seen.map((_, i) => (bodyOf(fake, i).response_format as { type: string }).type),
      ["json_schema", "json_object", "json_object"],
    );
    assert.equal(fake.seen[1]?.headers.authorization, `Bearer ${COMPATIBLE_KEY}`);
  });

  test("the compatible key is never sent to a URL it wasn't set for", async () => {
    const other = "https://other.example.test/v1/";
    const fake = fakeProvider([], { compatibleBaseUrl: other });
    const settings = aiSettings({
      provider: "openai-compatible",
      model: "local-model",
      baseUrl: COMPATIBLE_URL,
      consents: [
        consentFor("openai-compatible", COMPATIBLE_URL, true),
        consentFor("openai-compatible", other, true),
      ],
    });
    const h = await harness({ fake, redact: scanner.redact, settings });
    await h.keys.set("openai-compatible", COMPATIBLE_KEY, { baseUrl: COMPATIBLE_URL });
    h.settings = { ...settings, baseUrl: other };
    const result = await h.service.explain(scenario().fileInput, null, { regenerate: false });
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.code, "key_missing");
    assert.equal(fake.seen.length, 0);
  });
});
