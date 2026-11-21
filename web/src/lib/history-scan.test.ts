import assert from "node:assert/strict";
import { test } from "node:test";
import { HISTORY_INTRO, hasHistory, historyWarning, NO_GIT } from "./history-scan.ts";

test("only GitHub repositories and local folders have a history to scan", () => {
  assert.deepEqual((["github", "local", "upload"] as const).map(hasHistory), [true, true, false]);
});

test("each kind gets its own warning: pull-request refs for GitHub, git's own bugs for a folder", () => {
  const github = historyWarning("github");
  assert.match(github, /refs\/pull\/\*/);
  assert.match(github, /outside contributors/);
  const local = historyWarning("local");
  assert.match(local, /CVE-2024-32004/);
  assert.match(local, /folders you trust/);
  assert.notEqual(github, local);
});

test("the shared text says it's for this scan only, and without git what to do", () => {
  assert.match(HISTORY_INTRO, /daily re-scans never do/);
  assert.match(NO_GIT, /Install git/);
});
