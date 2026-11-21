import assert from "node:assert/strict";
import { test } from "node:test";
import { apiUrl, isOwner, isRef, isRepoName, isSha } from "./names.ts";

test("ordinary owners, repositories and refs pass", () => {
  for (const owner of ["sam-lee", "a", "Harbour-Labs9", "x".repeat(39)]) assert.ok(isOwner(owner));
  for (const name of ["notes", ".github", "my.repo", "a_b-c", "x".repeat(100)]) {
    assert.ok(isRepoName(name), name);
  }
  for (const ref of [
    "main",
    "heads/main",
    "tags/v1.2.3",
    "feature/x-1.2",
    "dependabot/npm_and_yarn/a-1.0",
  ]) {
    assert.ok(isRef(ref), ref);
  }
  assert.ok(isRef("4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090"));
});

test("dot segments, separators, escapes and controls are refused", () => {
  for (const owner of ["", "-a", "a_b", "a.b", "a/b", "a%2f", "x".repeat(40)]) {
    assert.equal(isOwner(owner), false, owner);
  }
  for (const name of [".", "..", "", "a/b", "a%2e", "a\u0000", "x".repeat(101)]) {
    assert.equal(isRepoName(name), false, name);
  }
  for (const ref of [
    "..",
    "a..b",
    "a/./b",
    "/a",
    "a/",
    "a//b",
    ".a",
    "a.lock",
    "a.",
    "a@{1}",
    "a+b",
  ]) {
    assert.equal(isRef(ref), false, ref);
  }
});

test("a SHA is 40 or 64 lowercase hex", () => {
  assert.ok(isSha("4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090"));
  assert.ok(isSha("a".repeat(64)));
  assert.equal(isSha("4F1C2B9E8D7A6C5B4A39281706F5E4D3C2B1A090"), false);
  assert.equal(isSha("a".repeat(41)), false);
});

test("API URLs keep their path exactly, or building them throws", () => {
  assert.equal(
    apiUrl(["repos", "o", "r", "commits", "heads", "main"], { per_page: "100" }),
    "https://api.github.com/repos/o/r/commits/heads/main?per_page=100",
  );
  assert.equal(apiUrl(["repos", "a?b#c"]), "https://api.github.com/repos/a%3Fb%23c");
  assert.throws(() => apiUrl(["repos", "..", "x"]), /changed while being parsed/);
});
