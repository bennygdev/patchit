import assert from "node:assert/strict";
import { test } from "node:test";
import { repoExample } from "../../test/fixtures/api.ts";
import { createRepoRequest, patchRepoRequest, repoListResponse, repoSummary } from "./repos.ts";

test("a repository summary parses, and refuses unknown fields", () => {
  assert.equal(repoSummary.safeParse(repoExample).success, true);
  assert.equal(repoSummary.safeParse({ ...repoExample, token: "x" }).success, false);
  const github = { ...repoExample.github, installationId: 1 };
  assert.equal(repoSummary.safeParse({ ...repoExample, github }).success, false);
  assert.equal(repoListResponse.safeParse({ repos: [repoExample] }).success, true);
});

test("a GitHub repository records the ref it scans, or null for the default branch", () => {
  const github = { ...repoExample.github, ref: "release/2.x" };
  assert.equal(repoSummary.safeParse({ ...repoExample, github }).success, true);
  const { ref: _ref, ...missing } = github;
  assert.equal(repoSummary.safeParse({ ...repoExample, github: missing }).success, false);
});

test("a new repository is GitHub or a local folder", () => {
  const github = { kind: "github", owner: "harbour-labs", name: "checkout" };
  assert.equal(createRepoRequest.safeParse(github).success, true);
  assert.equal(createRepoRequest.safeParse({ kind: "local", path: "/src/app" }).success, true);
  assert.equal(createRepoRequest.safeParse({ kind: "upload", path: "x" }).success, false);
  assert.equal(createRepoRequest.safeParse({ ...github, path: "/src" }).success, false);
});

test("GitHub names follow GitHub's rules", () => {
  const bad = { kind: "github", owner: "-bad", name: "checkout" };
  assert.equal(createRepoRequest.safeParse(bad).success, false);
  const slash = { kind: "github", owner: "harbour-labs", name: "a/b" };
  assert.equal(createRepoRequest.safeParse(slash).success, false);
});

test("a patch takes only the three fields", () => {
  assert.equal(patchRepoRequest.safeParse({ dailyRescan: false }).success, true);
  assert.equal(patchRepoRequest.safeParse({ kind: "local" }).success, false);
  assert.equal(patchRepoRequest.safeParse({ label: "x".repeat(201) }).success, false);
});
