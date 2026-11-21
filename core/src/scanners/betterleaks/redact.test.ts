import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { FILES, fakeTokens, tokenValues } from "../../../test/fixtures/betterleaks/fake-repo.ts";
import {
  type FakeInstall,
  fakeInstall,
  fakeRun,
} from "../../../test/fixtures/betterleaks/fake-run.ts";
import { bytesOf, loadReport } from "../../../test/fixtures/betterleaks/reports.ts";
import type { BetterleaksRequest } from "./outcome.ts";
import { REDACT_INPUT_MAX, redactLines, redactWithBetterleaks } from "./redact.ts";

const tokens = fakeTokens();
// The text the captured stdin report was taken from, with this run's token
const excerpt = `export const config = {\n  token: "${tokens.app}",\n  region: "ap-southeast-1",\n};\n`;
let install: FakeInstall;

before(async () => {
  install = await fakeInstall();
});
after(() => install.cleanup());

const request = (run: BetterleaksRequest["run"]): BetterleaksRequest => ({
  pins: install.pins,
  platform: install.platform,
  scannersDir: install.scannersDir,
  run,
});

function assertNoSecret(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of tokenValues(tokens)) assert.equal(text.includes(secret), false);
}

describe("redactLines", () => {
  test("replaces each flagged line whole, one marker per rule", () => {
    const text = "a\nb secret1 secret2\nc\nd\ne";
    const out = redactLines(text, [
      { startLine: 2, endLine: 2, ruleId: "github-pat" },
      { startLine: 2, endLine: 2, ruleId: "generic-api-key" },
      { startLine: 2, endLine: 2, ruleId: "github-pat" },
      { startLine: 3, endLine: 4, ruleId: "private-key" },
    ]);
    assert.equal(
      out,
      "a\n[REDACTED:github-pat] [REDACTED:generic-api-key]\n[REDACTED:private-key]\n[REDACTED:private-key]\ne",
    );
  });

  test("returns nothing when a mark falls outside the text or isn't a rule ID", () => {
    assert.equal(redactLines("a\nb", [{ startLine: 3, endLine: 3, ruleId: "x" }]), null);
    assert.equal(redactLines("a\nb", [{ startLine: 0, endLine: 1, ruleId: "x" }]), null);
    assert.equal(redactLines("a\nb", [{ startLine: 1, endLine: 9, ruleId: "x" }]), null);
    assert.equal(redactLines("a", [{ startLine: 1, endLine: 1, ruleId: "]x[" }]), null);
    assert.equal(redactLines("a\nb", []), "a\nb");
  });
});

describe("redactWithBetterleaks", () => {
  test("sends the text on stdin and replaces the flagged line", async () => {
    const fake = fakeRun({ exitCode: 3, report: bytesOf(loadReport("stdin-report.json")) });
    const result = await redactWithBetterleaks(excerpt, request(fake.run));
    assert.deepEqual(result, {
      ok: true,
      text: 'export const config = {\n[REDACTED:github-pat]\n  region: "ap-southeast-1",\n};\n',
      redactedLines: 1,
    });
    assert.equal(fake.recorded.args[0], "stdin");
    assert.deepEqual(fake.recorded.stdin, new TextEncoder().encode(excerpt));
    assertNoSecret(result);
  });

  test("a composite rule's other line goes too: the AWS secret key beside its key ID", async () => {
    const aws = loadReport("dir-report.json").find((r) => r.RuleID === "aws-access-token");
    const fake = fakeRun({ exitCode: 3, report: bytesOf([aws]) });
    const result = await redactWithBetterleaks(FILES.aws(tokens), request(fake.run));
    assert.deepEqual(result, {
      ok: true,
      text: "[default]\n[REDACTED:aws-access-token]\n[REDACTED:aws-access-token]\n",
      redactedLines: 2,
    });
  });

  test("clean text comes back unchanged", async () => {
    const fake = fakeRun({ exitCode: 0, report: bytesOf([]) });
    const result = await redactWithBetterleaks("nothing here\n", request(fake.run));
    assert.deepEqual(result, { ok: true, text: "nothing here\n", redactedLines: 0 });
  });

  test("an unredacted report returns no text, and its message names no value", async () => {
    const report = loadReport("stdin-report.json");
    const [first] = report;
    assert.ok(first !== undefined);
    first.Secret = tokens.app;
    const fake = fakeRun({ exitCode: 3, report: bytesOf(report) });
    const result = await redactWithBetterleaks(excerpt, request(fake.run));
    assert.equal(result.ok, false);
    assert.equal("text" in result, false);
    assertNoSecret(result);
  });

  test("a partial run, or lines outside the text, return no text", async () => {
    const partial = fakeRun({ exitCode: 1, report: bytesOf(loadReport("stdin-report.json")) });
    assert.equal((await redactWithBetterleaks(excerpt, request(partial.run))).ok, false);
    const short = fakeRun({ exitCode: 3, report: bytesOf(loadReport("stdin-report.json")) });
    assert.equal((await redactWithBetterleaks("one line only", request(short.run))).ok, false);
  });

  test("refuses text over the cap without running Betterleaks", async () => {
    const fake = fakeRun({ exitCode: 0, report: bytesOf([]) });
    const result = await redactWithBetterleaks("x".repeat(REDACT_INPUT_MAX + 1), request(fake.run));
    assert.equal(result.ok, false);
    assert.equal(fake.recorded.requests, 0);
  });

  test("no build for the platform is reported as not available", async () => {
    const result = await redactWithBetterleaks("x", { ...request(undefined), platform: null });
    assert.equal(result.ok ? null : result.reason, "not_available");
  });
});
