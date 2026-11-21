import assert from "node:assert/strict";
import { test } from "node:test";
import { compareChannels, compareDigest, parseChecksums } from "./channels.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

test("reads sha256sum files, with text or binary markers and CRLF lines", () => {
  const parsed = parseChecksums(`${A}  one.tar.gz\r\n${B} *two.zip\n\n`, "sums");
  assert.ok(parsed.ok);
  assert.equal(parsed.value.get("one.tar.gz"), A);
  assert.equal(parsed.value.get("two.zip"), B);
});

test("refuses odd lines and a name listed twice with two hashes", () => {
  for (const text of [`${A} one`, `${A.toUpperCase()}  one`, "not a sum", `${A}  one two`]) {
    const parsed = parseChecksums(text, "sums");
    assert.equal(parsed.ok, false, text);
  }
  assert.equal(parseChecksums(`${A}  one\n${B}  one\n`, "sums").ok, false);
  assert.ok(parseChecksums(`${A}  one\n${A}  one\n`, "sums").ok);
});

test("names the channel that disagrees", () => {
  const check = (local: string, github: string | null, project: string | null) => {
    const result = compareChannels({ name: "x", local, github, project, projectLabel: "sums" });
    return result.ok ? "ok" : result.check;
  };
  assert.equal(check(A, A, A), "ok");
  assert.equal(check(A, A, B), "project-sha256");
  assert.equal(check(A, B, A), "github-digest");
  assert.equal(check(A, B, B), "local-hash");
  assert.equal(check(A, B, C), "local-hash");
  assert.equal(check(A, null, A), "github-digest");
  assert.equal(check(A, A, null), "project-sha256");
});

test("files with one channel must still match GitHub's digest", () => {
  assert.ok(compareDigest("bundle", A, A).ok);
  const wrong = compareDigest("bundle", A, B);
  assert.equal(wrong.ok ? "" : wrong.check, "local-hash");
  const none = compareDigest("bundle", A, null);
  assert.equal(none.ok ? "" : none.check, "github-digest");
});
