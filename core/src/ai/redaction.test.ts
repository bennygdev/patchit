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
import { aiSettings, consentFor, planted, scenario } from "../../test/fixtures/ai/units.ts";

let scanner: StdinScanner;
before(async () => {
  scanner = await stdinScanner();
});
after(() => scanner.cleanup());

const anthropic = aiSettings({ consents: [consentFor("anthropic", "https://api.anthropic.com")] });
const openai = aiSettings({
  provider: "openai",
  model: "gpt-6-luna",
  consents: [consentFor("openai", "https://api.openai.com/v1")],
});

describe("the last redaction pass", () => {
  test("a planted token in an excerpt or an advisory never leaves, on either adapter", async () => {
    const tokens = planted();
    const { fileInput, packageInput } = scenario(tokens);
    for (const [settings, answer] of [
      [anthropic, () => anthropicMessage(validReply(["f1"]))],
      [openai, () => completion(validReply(["f1"]))],
    ] as const) {
      const fake = fakeProvider([answer(), answer()]);
      const h = await harness({ fake, redact: scanner.redact, settings });
      const records = [];
      for (const input of [fileInput, packageInput]) {
        const result = await h.service.explain(input, null, { regenerate: false });
        assert.ok(result.ok, result.ok ? "" : result.message);
        records.push(result.value.record);
      }
      assert.equal(fake.seen.length, 2);
      for (const seen of fake.seen) {
        for (const token of [tokens.inExcerpt, tokens.inAdvisory]) {
          assert.equal(seen.body.includes(token), false);
          assert.equal(seen.url.includes(token), false);
        }
        assert.match(seen.body, /\[REDACTED:github-pat\]/);
      }
      assert.equal(JSON.stringify(records).includes(tokens.inExcerpt), false);
      assert.equal(JSON.stringify(records).includes(tokens.inAdvisory), false);
    }
    // Betterleaks itself saw them: it's the one that found them, on this computer
    assert.ok(scanner.inputs.some((text) => text.includes(tokens.inExcerpt)));
    assert.ok(scanner.inputs.some((text) => text.includes(tokens.inAdvisory)));
  });

  test("file excerpts are masked; advisories keep their addresses", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const h = await harness({ fake, redact: scanner.redact, settings: anthropic });
    const preview = await h.service.preview(scenario().fileInput);
    assert.ok(preview.ok);
    const text = preview.value.payload;
    for (const gone of ["dev.lead@example.com", "10.20.30.40", "hunter2", "fe80::1ff"]) {
      assert.equal(text.includes(gone), false, gone);
    }
    for (const kept of ["[EMAIL]", "[IP]", "[REDACTED:url-credentials]"]) {
      assert.ok(text.includes(kept), kept);
    }
    const advisory = await h.service.preview(scenario().packageInput);
    assert.ok(advisory.ok && advisory.value.payload.includes("203.0.113.9"));
  });

  test("the preview is exactly what is sent", async () => {
    const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
    const h = await harness({ fake, redact: scanner.redact, settings: anthropic });
    const input = scenario().fileInput;
    const preview = await h.service.preview(input);
    const result = await h.service.explain(input, null, { regenerate: false });
    assert.ok(preview.ok && result.ok);
    const body = JSON.parse(fake.seen[0]?.body ?? "{}");
    assert.equal(body.system, preview.value.system);
    assert.equal(body.messages[0].content, preview.value.payload);
    assert.equal(result.value.record.sentPayload, preview.value.payload);
    assert.equal(preview.value.chars, preview.value.payload.length);
  });

  test("if the secret check fails or is missing, nothing is sent", async () => {
    for (const [fail, code] of [
      ["crash", "invalid_state"],
      ["missing", "scanner_unavailable"],
    ] as const) {
      scanner.fail = fail;
      try {
        const fake = fakeProvider([anthropicMessage(validReply(["f1"]))]);
        const h = await harness({ fake, redact: scanner.redact, settings: anthropic });
        const result = await h.service.explain(scenario().fileInput, null, { regenerate: false });
        assert.equal(!result.ok && result.code, code);
        const preview = await h.service.preview(scenario().fileInput);
        assert.equal(preview.ok, false);
        assert.equal(fake.seen.length, 0);
      } finally {
        scanner.fail = "none";
      }
    }
  });
});
