import assert from "node:assert/strict";
import { test } from "node:test";
import { secret, stored } from "../../../test/fixtures/findings/builders.ts";
import {
  fakeDeps,
  onlyInput,
  scanOf,
  targetsFor,
} from "../../../test/fixtures/prompts/scenarios.ts";
import { blockBody } from "../../../test/fixtures/prompts/sealed.ts";
import type { TrackedStatus } from "../../findings/schema.ts";
import { buildUnitPrompt } from "../prompt.ts";
import { keptOutOfGit } from "./secret.ts";

const COMMIT = "a".repeat(40);

async function promptFor(path: string, tracked: TrackedStatus, commits: string[] = []) {
  const f = stored({
    ...secret({ path, line: 2, ruleId: "generic-api-key", tracked, commits }),
  });
  const scan = scanOf({
    source: { kind: "local", label: "harbour-api" },
    targets: await targetsFor([f], [], fakeDeps({})),
    repoConfigs: [{ path: ".gitleaksignore", scanner: "betterleaks" }],
  });
  return buildUnitPrompt(onlyInput([f], scan)).markdown;
}

test("an untracked .env is kept out of git, not emptied, and its check is git check-ignore", async () => {
  const markdown = await promptFor(".env", "untracked");
  const steps = blockBody(markdown, "steps");
  assert.ok(steps.includes("Don't remove the secrets in `.env`"));
  assert.ok(steps.includes("needs rotating only if it was ever committed or shared"));
  assert.ok(!steps.includes("rotate (revoke and replace)") && !steps.includes("filter-repo"));
  assert.ok(blockBody(markdown, "target").startsWith("Keep out of git:"));
  const checks = blockBody(markdown, "checks");
  assert.ok(checks.includes("1. `git check-ignore -v .env`"));
  // No check reads Betterleaks' ignore files here, so the config caveat has nothing to say
  assert.ok(!checks.includes("betterleaks") && !checks.includes("own scanner config"));
});

test("an untracked file that was once committed is a leak: rotate, remove and purge", async () => {
  const markdown = await promptFor(".env", "untracked", [COMMIT]);
  const steps = blockBody(markdown, "steps");
  assert.ok(steps.includes("rotate (revoke and replace)") && steps.includes("git filter-repo"));
  assert.ok(blockBody(markdown, "target").startsWith("Rotate, then remove:"));
  const checks = blockBody(markdown, "checks");
  assert.ok(checks.includes("betterleaks dir") && checks.includes("own scanner config"));
});

test("a secret in untracked code, or in a tracked .env, still gets rotate-then-remove", async () => {
  for (const [path, tracked] of [
    ["src/config.ts", "untracked"],
    [".env", "tracked"],
    [".env", "unknown"],
  ] as const) {
    const steps = blockBody(await promptFor(path, tracked), "steps");
    assert.ok(steps.includes("rotate (revoke and replace)"), `${path} ${tracked}`);
  }
});

test("kept out of git only when every secret is untracked with no commit found", () => {
  const clean = { tracked: "untracked" as const, commits: 0 };
  assert.equal(keptOutOfGit("deploy/.env.production", [clean, clean]), true);
  assert.equal(keptOutOfGit("certs/server.key", [clean]), true);
  assert.equal(keptOutOfGit(".env", [clean, { ...clean, commits: 1 }]), false);
  assert.equal(keptOutOfGit(".env", [clean, { ...clean, tracked: "history" }]), false);
  assert.equal(keptOutOfGit("app.env.ts", [clean]), false);
  assert.equal(keptOutOfGit(".env", []), false);
});
