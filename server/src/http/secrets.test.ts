import assert from "node:assert/strict";
import { test } from "node:test";
import { newSecret, SECRET_PATTERN, sameSecret } from "./secrets.ts";

test("secrets are 32 random bytes in base64url", () => {
  const seen = new Set(Array.from({ length: 100 }, newSecret));
  assert.equal(seen.size, 100);
  for (const secret of seen) {
    assert.match(secret, SECRET_PATTERN);
    assert.equal(Buffer.from(secret, "base64url").length, 32);
  }
});

test("sameSecret matches only the exact secret, whatever the lengths", () => {
  const secret = newSecret();
  assert.equal(sameSecret(secret, secret), true);
  assert.equal(sameSecret(`${secret}x`, secret), false);
  assert.equal(sameSecret(secret.slice(1), secret), false);
  assert.equal(sameSecret("", secret), false);
  assert.equal(sameSecret(newSecret(), secret), false);
});
