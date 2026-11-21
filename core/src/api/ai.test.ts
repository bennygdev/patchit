import assert from "node:assert/strict";
import { test } from "node:test";
import { explanationExample, ids } from "../../test/fixtures/api.ts";
import { credentialUrl } from "../../test/fixtures/secrets.ts";
import {
  AI_SUMMARY_MAX,
  consentRequest,
  explanation,
  explanationResponse,
  previewResponse,
  providerInfo,
} from "./ai.ts";

test("an explanation parses, and refuses unknown fields", () => {
  assert.equal(explanation.safeParse(explanationExample).success, true);
  assert.equal(explanation.safeParse({ ...explanationExample, html: "<b>" }).success, false);
  const response = {
    explanation: explanationExample,
    sentPayload: "{}",
    sentSystemPromptVersion: 1,
  };
  assert.equal(explanationResponse.safeParse(response).success, true);
});

test("AI output keeps its length caps", () => {
  const output = { ...explanationExample.output, summary: "x".repeat(AI_SUMMARY_MAX + 1) };
  assert.equal(explanation.safeParse({ ...explanationExample, output }).success, false);
  const ref = { ...explanationExample.output, findings: [{ ref: "f1" }] };
  assert.equal(explanation.safeParse({ ...explanationExample, output: ref }).success, false);
});

test("a preview carries the exact payload", () => {
  const preview = {
    provider: "gemini",
    model: "gemini-3-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    trainsOnInput: true,
    consentNeeded: true,
    notice: "Google may use what's sent to improve its products.",
    system: "You explain security findings.",
    payload: '{"unit":{"kind":"package"}}',
    chars: 27,
  };
  assert.equal(previewResponse.safeParse(preview).success, true);
  assert.equal(previewResponse.safeParse({ ...preview, key: "x" }).success, false);
});

test("providers and consent use the known IDs", () => {
  const provider = {
    id: "ollama",
    name: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1/",
    keyName: null,
    needsKey: false,
    trainsOnInput: false,
    termsUrl: null,
    notice: "Runs on this machine.",
    suggestedModel: "qwen3.5:9b",
  };
  assert.equal(providerInfo.safeParse(provider).success, true);
  assert.equal(providerInfo.safeParse({ ...provider, keyName: "github" }).success, false);
  const body = { provider: "mistral", baseUrl: "https://x.test", trainsOnInput: false };
  assert.equal(consentRequest.safeParse(body).success, false);
  const ftp = { provider: "openai-compatible", baseUrl: "ftp://x.test", trainsOnInput: true };
  assert.equal(consentRequest.safeParse(ftp).success, false);
  const creds = {
    provider: "openai-compatible",
    baseUrl: credentialUrl("https", "u", "p", "x.test"),
    trainsOnInput: true,
  };
  assert.equal(consentRequest.safeParse(creds).success, false);
  assert.equal(ids.unit.length, 16);
});
