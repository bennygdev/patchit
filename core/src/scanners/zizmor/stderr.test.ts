import assert from "node:assert/strict";
import { test } from "node:test";
import { captured, capturePlatform, captureRoot } from "../../../test/fixtures/zizmor/captures.ts";
import { readStderr } from "./stderr.ts";

const MIXED_COMPLETED = [
  ".github/dependabot.yml",
  ".github/workflows/good.yml",
  ".github/workflows/twice.yml",
  ".pre-commit-config.yaml",
  "actions/setup/action.yml",
  "sub/.github/workflows/nested.yml",
];

// Pins zizmor v1.32.0's log lines: a pin bump that changes them fails here
for (const os of ["linux", "windows"] as const) {
  test(`${os}: the captured warnings give the completed, invalid and unnamed files`, () => {
    const facts = readStderr(
      captured(os, "mixed").stderr,
      captureRoot(os, "mixed"),
      capturePlatform(os),
    );
    assert.deepEqual([...facts.completed].sort(), MIXED_COMPLETED);
    assert.deepEqual(facts.invalid, [".github/workflows/not-a-workflow.yml"]);
    assert.equal(facts.unnamed, 1);
    assert.equal(facts.mode, "generic");
  });
}

test("a Git root's warnings say so, and a clean run has no warnings", () => {
  const git = readStderr(captured("linux", "mixed-git").stderr, "/scan/mixed-git", "linux");
  assert.equal(git.mode, "repo_root");
  assert.ok(!git.completed.has("sub/.github/workflows/nested.yml"));
  const bad = readStderr(captured("linux", "bad").stderr, "/scan/bad", "linux");
  assert.deepEqual(
    [...bad.completed, bad.invalid, bad.unnamed, bad.mode],
    [".github/workflows/bad.yml", [], 0, null],
  );
});

const warn = (message: string) =>
  ` WARN collect_inputs:collect_from_dir{path="/r"}:collect_from_generic_dir{path="/r" root=None}: zizmor::registry::input: ${message}`;

test("a file name holding ' as ' still gives the right path", () => {
  const line = warn(
    "failed to validate file:///r/.github/workflows/a as workflow: b.yml as workflow: input does not match expected validation schema",
  );
  const facts = readStderr(Buffer.from(`${line}\n`), "/r", "linux");
  assert.deepEqual(facts.invalid, [".github/workflows/a as workflow: b.yml"]);
});

test("a warning patchit can't place is counted, never dropped", () => {
  const lines = [
    warn("failed to validate file:///elsewhere/x.yml as workflow: nope"),
    warn("failed to validate file:///r/README.md as workflow: nope"),
    warn("failed to parse input: did not find expected node content at line 4 column 1"),
    `${String.fromCharCode(0x1b)}[33m WARN${String.fromCharCode(0x1b)}[0m x: zizmor::registry::input: failed to parse input: y`,
    " INFO audit: zizmor: done completed /elsewhere/a.yml",
    "",
  ];
  const facts = readStderr(Buffer.from(lines.join("\r\n")), "/r", "linux");
  assert.deepEqual([facts.invalid, facts.unnamed, facts.completed.size], [[], 4, 0]);
});
