import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type StdinScanner, stdinScanner } from "../../test/fixtures/ai/betterleaks.ts";
import {
  anthropicMessage,
  anthropicRefusal,
  type FakeProvider,
  fakeProvider,
  json,
  validReply,
} from "../../test/fixtures/ai/providers.ts";
import { harness } from "../../test/fixtures/ai/service.ts";
import { ANTHROPIC_KEY, aiSettings, consentFor, scenario } from "../../test/fixtures/ai/units.ts";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { ANTHROPIC_EFFORT, ANTHROPIC_MAX_TOKENS } from "./anthropic.ts";
import { OUTPUT_JSON_SCHEMA } from "./output.ts";
import { SYSTEM_PROMPT } from "./system-prompt.ts";

const BASE = "https://api.anthropic.com";
let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const settings = (patch = {}) =>
  aiSettings({ consents: [consentFor("anthropic", BASE)], ...patch });

async function explainWith(fake: FakeProvider, patch = {}) {
  const h = await harness({ fake, redact: scanner.redact, settings: settings(patch) });
  return h.service.explain(scenario().packageInput, null, { regenerate: false });
}

function bodyOf(fake: FakeProvider, i = 0): Record<string, unknown> {
  return JSON.parse(fake.seen[i]?.body ?? "{}");
}

describe("the Anthropic adapter", () => {
  test("sends one tool-less Messages call with schema output and no sampling parameters", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const result = await explainWith(fake);
    assert.equal(result.ok && result.value.record.state, "current");
    assert.equal(fake.seen.length, 1);
    const [seen] = fake.seen;
    assert.equal(seen?.url, `${BASE}/v1/messages`);
    assert.equal(seen?.method, "POST");
    const body = bodyOf(fake);
    assert.deepEqual(Object.keys(body).sort(), [
      "max_tokens",
      "messages",
      "model",
      "output_config",
      "system",
    ]);
    assert.equal(body.model, "claude-haiku-5-5");
    assert.equal(body.max_tokens, ANTHROPIC_MAX_TOKENS);
    assert.equal(body.system, SYSTEM_PROMPT);
    assert.deepEqual(body.output_config, {
      effort: ANTHROPIC_EFFORT,
      format: { type: "json_schema", schema: OUTPUT_JSON_SCHEMA },
    });
    const messages = body.messages as { role: string; content: string }[];
    assert.equal(messages.length, 1);
    assert.equal(messages[0]?.role, "user");
    assert.equal(result.ok && messages[0]?.content, result.ok && result.value.record.sentPayload);
  });

  test("sends only its own headers, whatever the environment says", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      ANTHROPIC_API_KEY: fakeSecret("sk-ant", "-from-another-tool"),
      ANTHROPIC_BASE_URL: "https://evil.example",
      ANTHROPIC_CUSTOM_HEADERS: "X-Leak: from-env",
      ANTHROPIC_LOG: "debug",
    });
    const logged: unknown[] = [];
    const spies = ["log", "info", "warn", "error", "debug"] as const;
    const originals = spies.map((name) => console[name]);
    for (const name of spies) console[name] = (...args: unknown[]) => void logged.push(args);
    try {
      const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
      await explainWith(fake);
      const headers = fake.seen[0]?.headers ?? {};
      assert.deepEqual(Object.keys(headers).sort(), [
        "accept",
        "anthropic-version",
        "authorization",
        "content-type",
        "user-agent",
      ]);
      assert.equal(headers.authorization, `Bearer ${ANTHROPIC_KEY}`);
      assert.equal(headers["user-agent"], "patchit/0.1.0");
      assert.equal(fake.seen[0]?.url.startsWith(BASE), true);
      assert.deepEqual(logged, []);
    } finally {
      spies.forEach((name, i) => {
        const original = originals[i];
        if (original !== undefined) console[name] = original;
      });
      process.env = saved;
    }
  });

  test("a refusal is a declined explanation with its category, not an error", async () => {
    const fake = fakeProvider([anthropicRefusal("cyber")]);
    const result = await explainWith(fake);
    assert.ok(result.ok);
    const record = result.value.record;
    assert.equal(record.state, "declined");
    assert.deepEqual(record.declined, {
      category: "cyber",
      message:
        "This model declined (cyber). Try another model, or copy the fix prompt into your own agent.",
    });
    assert.equal(record.output, null);
    assert.equal(fake.seen.length, 1);
  });

  test("an odd refusal category is shown as none", async () => {
    const fake = fakeProvider([anthropicRefusal("<b>Click here</b>")]);
    const result = await explainWith(fake);
    assert.equal(result.ok && result.value.record.declined?.category, null);
  });

  test("a refusal is retried once on the fallback model", async () => {
    const fake = fakeProvider([
      anthropicRefusal("cyber"),
      anthropicMessage(validReply(["f1"]), { model: "claude-sonnet-5-5" }),
    ]);
    const result = await explainWith(fake, { fallbackModel: "claude-sonnet-5-5" });
    assert.ok(result.ok);
    assert.equal(result.value.record.state, "current");
    assert.equal(result.value.record.model, "claude-sonnet-5-5");
    assert.deepEqual(
      fake.seen.map((_, i) => bodyOf(fake, i).model),
      ["claude-haiku-5-5", "claude-sonnet-5-5"],
    );
  });

  test("a fallback that refuses too is declined, after exactly two calls", async () => {
    const fake = fakeProvider([anthropicRefusal("cyber"), anthropicRefusal("cyber")]);
    const result = await explainWith(fake, { fallbackModel: "claude-sonnet-5-5" });
    assert.equal(result.ok && result.value.record.state, "declined");
    assert.equal(fake.seen.length, 2);
  });

  test("a cut-off reply is invalid: retried once, then invalid_output", async () => {
    // Even JSON that parses: a reply cut at the cap may be missing what came after
    const cut = () => anthropicMessage(validReply(["f1"]), { stop: "max_tokens" });
    const fake = fakeProvider([cut(), cut()]);
    const result = await explainWith(fake);
    assert.equal(result.ok && result.value.record.state, "invalid_output");
    assert.equal(fake.seen.length, 2);
  });

  test("an invalid reply then a good one gives the good one", async () => {
    const fake = fakeProvider([anthropicMessage("not json"), anthropicMessage(validReply(["f1"]))]);
    const result = await explainWith(fake);
    assert.equal(result.ok && result.value.record.state, "current");
  });

  test("HTTP errors are upstream errors with plain messages, never the provider's body", async () => {
    const body = {
      type: "error",
      error: { type: "authentication_error", message: "secret detail" },
    };
    for (const [status, want] of [
      [401, /rejected the key \(401\)/],
      [529, /had an error \(529\)/],
      [429, /limiting requests/],
    ] as const) {
      const fake = fakeProvider([json(status, body)]);
      const result = await explainWith(fake);
      assert.equal(result.ok, false);
      if (result.ok) continue;
      assert.equal(result.code, "upstream_error");
      assert.match(result.message, want);
      assert.equal(result.message.includes("secret detail"), false);
      assert.equal(fake.seen.length, 1, "maxRetries is 0: patchit's queue retries");
    }
  });

  test("lists models from the provider's models endpoint", async () => {
    const fake = fakeProvider([
      json(200, {
        data: [
          {
            type: "model",
            id: "claude-haiku-5-5",
            display_name: "Claude Haiku 5.5",
            created_at: "2026-10-01T00:00:00Z",
          },
          {
            type: "model",
            id: "bad id with spaces",
            display_name: "x",
            created_at: "2026-10-01T00:00:00Z",
          },
        ],
        has_more: false,
        first_id: "claude-haiku-5-5",
        last_id: "claude-haiku-5-5",
      }),
    ]);
    const h = await harness({ fake, redact: scanner.redact, settings: settings() });
    const listed = await h.service.models();
    assert.deepEqual(listed, {
      ok: true,
      value: { models: [{ id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }] },
    });
    assert.equal(fake.seen[0]?.method, "GET");
    assert.match(fake.seen[0]?.url ?? "", /^https:\/\/api\.anthropic\.com\/v1\/models\?limit=100/);
  });
});
