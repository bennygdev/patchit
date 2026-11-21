import assert from "node:assert/strict";
import { test } from "node:test";
import { putKeyRequest } from "../api/keys.ts";
import { checkKeyValue, MAX_KEY_CHARS } from "./value.ts";

test("trims the value and keeps what's inside", () => {
  assert.deepEqual(checkKeyValue("  sk-test-abc \n"), { ok: true, value: "sk-test-abc" });
});

test("refuses empty, too long, control characters and broken Unicode", () => {
  assert.deepEqual(checkKeyValue(""), { ok: false, problem: "empty" });
  assert.deepEqual(checkKeyValue(" \t\n "), { ok: false, problem: "empty" });
  assert.deepEqual(checkKeyValue("a".repeat(MAX_KEY_CHARS + 1)), {
    ok: false,
    problem: "too_long",
  });
  for (const bad of ["ab\ncd", "ab\u0000cd", "ab\u001bcd", "ab\u007fcd", "ab\u0085cd"]) {
    assert.deepEqual(checkKeyValue(bad), { ok: false, problem: "control_character" }, bad);
  }
  assert.deepEqual(checkKeyValue("ab\ud800cd"), { ok: false, problem: "malformed" });
});

test("accepts exactly 8,192 characters, the same edge as the API schema", () => {
  const longest = "a".repeat(MAX_KEY_CHARS);
  assert.equal(checkKeyValue(longest).ok, true);
  assert.equal(putKeyRequest.safeParse({ value: longest }).success, true);
  assert.equal(putKeyRequest.safeParse({ value: `${longest}a` }).success, false);
});
