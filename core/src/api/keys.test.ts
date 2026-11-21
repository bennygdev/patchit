import assert from "node:assert/strict";
import { test } from "node:test";
import { keysResponse, putKeyRequest, settableKeyName } from "./keys.ts";

test("the key list says only whether a key is set and where from", () => {
  const body = { keys: [{ name: "openai", set: true, source: "env", writable: false }] };
  assert.equal(keysResponse.safeParse(body).success, true);
  const leaky = { keys: [{ ...body.keys[0], value: "sk-x" }] };
  assert.equal(keysResponse.safeParse(leaky).success, false);
});

test("a key value is trimmed, 1 to 8,192 characters, with no control characters", () => {
  const parsed = putKeyRequest.safeParse({ value: " sk-ant-abc " });
  assert.equal(parsed.success && parsed.data.value, "sk-ant-abc");
  assert.equal(putKeyRequest.safeParse({ value: "" }).success, false);
  assert.equal(putKeyRequest.safeParse({ value: "x".repeat(8193) }).success, false);
  assert.equal(putKeyRequest.safeParse({ value: "sk\u0000x" }).success, false);
  assert.equal(putKeyRequest.safeParse({ value: "x", name: "openai" }).success, false);
});

test("the GitHub token can't be set as a key", () => {
  assert.equal(settableKeyName.safeParse("anthropic").success, true);
  assert.equal(settableKeyName.safeParse("github").success, false);
});
