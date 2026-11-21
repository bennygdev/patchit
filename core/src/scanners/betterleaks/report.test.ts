import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeTokens, tokenValues } from "../../../test/fixtures/betterleaks/fake-repo.ts";
import {
  bytesOf,
  FIRST_COMMIT,
  FIXTURE_ROOT,
  loadReport,
  type RawResult,
} from "../../../test/fixtures/betterleaks/reports.ts";
import { parseReport, REPORT_MESSAGES } from "./report.ts";

const tokens = fakeTokens();
const secrets = tokenValues(tokens);

function assertNoSecret(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of secrets) assert.equal(text.includes(secret), false, "a fake token leaked");
}

// A captured report with one result changed, as a broken or hostile Betterleaks would write it
function withFirst(change: (result: RawResult) => void): Uint8Array {
  const report = loadReport("dir-report.json");
  const first = report[0];
  assert.ok(first !== undefined);
  change(first);
  return bytesOf(report);
}

describe("parseReport on reports captured from v1.10.1", () => {
  test("reads the working-tree report", () => {
    const parsed = parseReport(bytesOf(loadReport("dir-report.json")));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const root = FIXTURE_ROOT.replaceAll("\\", "/");
    assert.deepEqual(
      parsed.hits.map((h) => [h.ruleId, h.file.slice(root.length + 1), h.startLine, h.match]),
      [
        ["github-pat", "allowed.js", 1, "REDACTED"],
        ["github-pat", ".env", 1, "REDACTED"],
        ["github-pat", "app.js", 2, "REDACTED"],
        ["aws-access-token", "config/aws.ini", 2, "REDACTED"],
      ],
    );
    assert.ok(parsed.hits.every((h) => h.commit === null && h.date === null));
    // The AWS key ID's secret key, on the next line, as a line number only
    assert.deepEqual(parsed.hits[3]?.componentLines, [{ startLine: 3, endLine: 3 }]);
    assert.deepEqual(parsed.hits[0]?.componentLines, []);
  });

  test("reads the history report's commits and dates", () => {
    const parsed = parseReport(bytesOf(loadReport("git-report.json")));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const old = parsed.hits.find((h) => h.file === "old.js");
    assert.equal(old?.commit, FIRST_COMMIT);
    assert.equal(old?.date, "2026-11-20T09:00:00.000Z");
  });

  test("keeps only the allowlisted fields", () => {
    const parsed = parseReport(bytesOf(loadReport("git-report.json")));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const keys = new Set(parsed.hits.flatMap((h) => Object.keys(h)));
    assert.deepEqual([...keys].sort(), [
      "commit",
      "componentLines",
      "date",
      "description",
      "endColumn",
      "endLine",
      "file",
      "match",
      "ruleId",
      "startColumn",
      "startLine",
    ]);
    // Author, email and message are the repository's, and never read
    assert.equal(JSON.stringify(parsed).includes("patchit test"), false);
    assert.equal(JSON.stringify(parsed).includes("example.invalid"), false);
  });
});

describe("parseReport's redaction check", () => {
  test("drops raw text in fields outside the allowlist", () => {
    const bytes = withFirst((r) => {
      r.Fragment = { Raw: `const sample = "${tokens.allowed}";` };
      r.Line = `token = ${tokens.app}`;
      r.Message = tokens.env;
      r.Attributes = { fragment_raw: tokens.old, path: "x" };
    });
    const parsed = parseReport(bytes);
    assert.equal(parsed.ok, true);
    assertNoSecret(parsed);
  });

  const discarded: [string, (r: RawResult) => void][] = [
    ["a raw Secret", (r) => (r.Secret = tokens.app)],
    ["a partly redacted Secret", (r) => (r.Secret = `${tokens.app.slice(0, 8)}...`)],
    ["an empty Secret", (r) => (r.Secret = "")],
    ["no Secret", (r) => delete r.Secret],
    ["a Match without REDACTED", (r) => (r.Match = `token = "${tokens.app}"`)],
    [
      "a component's raw Secret",
      (r) => (r.ComponentSets = [{ components: [{ RuleID: "x", Secret: tokens.awsSecret }] }]),
    ],
    ["nesting too deep to check", (r) => (r.Deep = [[[[[[[[[{ a: 1 }]]]]]]]]])],
  ];
  for (const [name, change] of discarded) {
    test(`discards the whole report for ${name}`, () => {
      const parsed = parseReport(withFirst(change));
      assert.deepEqual(parsed, { ok: false, problem: "redaction_failed" });
      assertNoSecret(parsed);
    });
  }

  test("checks every result, not just the first", () => {
    const report = loadReport("git-report.json");
    const last = report.at(-1);
    assert.ok(last !== undefined);
    last.Secret = tokens.awsKeyId;
    assert.deepEqual(parseReport(bytesOf(report)), { ok: false, problem: "redaction_failed" });
  });

  test("its message names no value", () => {
    for (const message of Object.values(REPORT_MESSAGES)) assertNoSecret(message);
  });
});

describe("parseReport's shape checks", () => {
  test("refuses non-JSON, non-arrays and bad UTF-8", () => {
    assert.deepEqual(parseReport(new TextEncoder().encode("{")), {
      ok: false,
      problem: "not_json",
    });
    assert.deepEqual(parseReport(new Uint8Array([0x5b, 0xff, 0x5d])), {
      ok: false,
      problem: "not_json",
    });
    assert.deepEqual(parseReport(bytesOf({ findings: [] })), { ok: false, problem: "bad_shape" });
  });

  test("an empty report is fine", () => {
    assert.deepEqual(parseReport(bytesOf([])), { ok: true, hits: [] });
  });

  const bad: [string, (r: RawResult) => void][] = [
    ["a rule ID that isn't ours", (r) => (r.RuleID = "../etc")],
    ["a negative line", (r) => (r.StartLine = -1)],
    ["a fractional column", (r) => (r.StartColumn = 1.5)],
    ["a short commit", (r) => (r.Commit = "abc123")],
    ["a date that isn't ISO", (r) => (r.Date = "yesterday")],
    ["a missing file", (r) => delete r.File],
  ];
  for (const [name, change] of bad) {
    test(`refuses ${name}`, () => {
      assert.deepEqual(parseReport(withFirst(change)), { ok: false, problem: "bad_shape" });
    });
  }
});
