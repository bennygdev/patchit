import assert from "node:assert/strict";
import { test } from "node:test";
import { parseStoredToken, serializeToken } from "./token.ts";

test("the stored JSON round-trips, and unknown or malformed fields are refused", () => {
  const token = {
    kind: "app" as const,
    accessToken: "ghu_abc",
    refreshToken: "ghr_def",
    accessExpiresAt: "2026-11-21T11:00:00.000Z",
    refreshExpiresAt: "2027-05-24T03:00:00.000Z",
  };
  assert.deepEqual(parseStoredToken(serializeToken(token)), token);
  assert.equal(parseStoredToken(JSON.stringify({ ...token, extra: 1 })), null);
  assert.equal(parseStoredToken(JSON.stringify({ ...token, accessToken: "a b" })), null);
  assert.equal(parseStoredToken(JSON.stringify({ ...token, kind: "oauth" })), null);
  assert.equal(parseStoredToken("{broken"), null);
});

test("a token with a header-breaking character never parses", () => {
  for (const raw of ["ghp_a\r\nX: 1", "ghp_a b", "ghp_é", ""]) {
    assert.equal(parseStoredToken(raw), null, JSON.stringify(raw));
  }
});
