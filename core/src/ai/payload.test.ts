import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CONFIG_PATH, planted, scenario, WORKFLOW_PATH } from "../../test/fixtures/ai/units.ts";
import { secret, stored } from "../../test/fixtures/findings/builders.ts";
import { inputsOf, scanOf } from "../../test/fixtures/prompts/scenarios.ts";
import { AI_PAYLOAD_MAX_CHARS } from "../api/ai.ts";
import { fitPayload, payloadText } from "./caps.ts";
import { PAYLOAD_EXCERPT_MAX_LINES, PAYLOAD_LINE_MAX_CHARS } from "./excerpts.ts";
import { TRAINING_NOTE } from "./notices.ts";
import { buildPayload, type PayloadInput } from "./payload.ts";

const keysIn = (value: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(value)) for (const v of value) keysIn(v, out);
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysIn(v, out);
    }
  }
  return out;
};

describe("the full payload", () => {
  test("a package unit: advisory, package and path, no excerpts, no fingerprints", () => {
    const { packageInput } = scenario();
    const { payload, refs } = buildPayload(packageInput, false);
    const [f] = payload.findings;
    assert.deepEqual(payload.unit, {
      kind: "package",
      title: "Upgrade `left-pad` `1.0.0` in `npm`",
    });
    assert.deepEqual(f, {
      ref: "f1",
      kind: "package",
      ids: ["GHSA-aaaa-bbbb-cccc", "CVE-2026-1001"],
      title: "Prototype pollution in left-pad",
      severity: "Critical (9.8)",
      kev: true,
      epss: "41% (91st percentile)",
      package: { ecosystem: "npm", name: "left-pad", version: "1.0.0", fixedVersions: ["1.3.0"] },
      rule: null,
      path: "package-lock.json",
      line: null,
    });
    assert.deepEqual(payload.excerpts, []);
    assert.equal(payload.advisories[0]?.id, "GHSA-aaaa-bbbb-cccc");
    const fingerprint = packageInput.findings[0]?.finding.fingerprint ?? "";
    assert.equal(refs.get("f1"), fingerprint);
    assert.equal(payloadText(payload).includes(fingerprint), false);
  });

  test("a file unit: ±20 stored lines, the secret's own line replaced again", () => {
    const { fileInput } = scenario();
    const { payload } = buildPayload(fileInput, false);
    const [excerpt] = payload.excerpts ?? [];
    assert.equal(excerpt?.path, CONFIG_PATH);
    assert.equal(excerpt?.startLine, 1);
    assert.equal(excerpt?.endLine, 30);
    assert.equal(excerpt?.text.split("\n")[11], "[REDACTED:generic-api-key]");
    assert.equal(payload.findings[0]?.rule?.id, "generic-api-key");
    assert.equal(payload.findings[0]?.line, 12);
  });

  test("a secret's lines are replaced even if a stored excerpt still held them", () => {
    const f = stored(secret({ path: "src/leak.ts", line: 2, ruleId: "generic-api-key" }));
    const text = ["const a = 1;", 'const apiKey = "not-redacted-at-scan";', "const b = 2;"].join(
      "\n",
    );
    const scan = scanOf({
      excerpts: { [f.fingerprint]: { ranges: [{ startLine: 1, endLine: 3, text }] } },
    });
    const [input] = inputsOf([f], scan);
    assert.ok(input);
    const sent = payloadText(buildPayload(input, false).payload);
    assert.equal(sent.includes("not-redacted-at-scan"), false);
    assert.ok(sent.includes("[REDACTED:generic-api-key]"));
  });

  test("a file that commonly holds secrets is never excerpted", () => {
    const f = stored(secret({ path: "deploy/.env", line: 2 }));
    const scan = scanOf({
      excerpts: {
        [f.fingerprint]: { ranges: [{ startLine: 1, endLine: 3, text: "A=1\nB=2\nC=3" }] },
      },
    });
    const [input] = inputsOf([f], scan);
    assert.ok(input);
    const { payload } = buildPayload(input, false);
    assert.deepEqual(payload.excerpts, []);
    assert.match(payload.notes.join(" "), /never sends files that commonly hold secrets/);
  });

  test("a file whose redaction failed at scan time sends a note, not text", () => {
    const f = stored(secret({ path: "src/a.ts", line: 2 }));
    const [input] = inputsOf(
      [f],
      scanOf({ excerpts: { [f.fingerprint]: { error: "redaction_failed" } } }),
    );
    assert.ok(input);
    const { payload } = buildPayload(input, false);
    assert.deepEqual(payload.excerpts, []);
    assert.match(payload.notes.join(" "), /redaction failed during the scan/);
  });

  test("excerpts are looked up by fingerprint and merged per file; paths aren't keys", () => {
    const path = "src/two.ts";
    const a = stored(secret({ path, line: 25, occurrence: 0 }));
    const b = stored(secret({ path, line: 30, occurrence: 1 }));
    const text = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`).join("\n");
    const scan = scanOf({
      excerpts: {
        [a.fingerprint]: { ranges: [{ startLine: 5, endLine: 45, text: text(5, 45) }] },
        [b.fingerprint]: { ranges: [{ startLine: 10, endLine: 50, text: text(10, 50) }] },
        [path]: { ranges: [{ startLine: 1, endLine: 1, text: "keyed by path: never used" }] },
      },
    });
    const [input] = inputsOf([a, b], scan);
    assert.ok(input);
    const { payload } = buildPayload(input, false);
    assert.deepEqual(
      payload.excerpts?.map((e) => [e.startLine, e.endLine]),
      [[5, 50]],
    );
    assert.equal(payloadText(payload).includes("keyed by path"), false);
  });
});

describe("a provider that trains on input", () => {
  test("gets package names, versions and advisory text only, never file lines or paths", () => {
    const { all } = scenario(planted());
    for (const input of all) {
      const { payload } = buildPayload(input, true);
      const text = payloadText(payload);
      const keys = keysIn(payload);
      for (const key of ["excerpts", "path", "line"]) assert.equal(keys.has(key), false, key);
      for (const path of [CONFIG_PATH, WORKFLOW_PATH, "package-lock.json"]) {
        assert.equal(text.includes(path), false, path);
      }
      assert.equal(text.includes("const line"), false);
      assert.equal(text.includes("github.event"), false);
      assert.deepEqual(payload.notes, [TRAINING_NOTE]);
      if (input.unit.kind === "file") assert.equal(payload.unit.title, "Fix a file");
    }
  });

  test("a secret sends its rule alone; a workflow finding adds the docs link", () => {
    const { fileInput, workflowInput } = scenario();
    assert.deepEqual(buildPayload(fileInput, true).payload.findings, [
      {
        ref: "f1",
        kind: "secret",
        rule: { id: "generic-api-key", description: "Generic API key" },
      },
    ]);
    assert.deepEqual(buildPayload(workflowInput, true).payload.findings, [
      {
        ref: "f1",
        kind: "workflow",
        rule: {
          id: "template-injection",
          description: "Code injection via template expansion",
          docs: "https://docs.zizmor.sh/audits/#template-injection",
        },
      },
    ]);
  });

  test("a package keeps its advisory text and package data", () => {
    const { packageInput } = scenario();
    const { payload } = buildPayload(packageInput, true);
    assert.equal(payload.findings[0]?.package?.name, "left-pad");
    assert.match(payload.advisories[0]?.details ?? "", /pollutes Object\.prototype/);
  });
});

// Five secrets 41 lines apart in one file, each line 500 characters: over every cap
function bigFile(): PayloadInput {
  const path = "src/big.ts";
  const findings = [0, 1, 2, 3, 4].map((i) =>
    stored(secret({ path, line: 21 + i * 41, occurrence: i })),
  );
  const line = (n: number) => `${n}:${"x".repeat(500)}`;
  const stored41 = (at: number) => {
    const text = Array.from({ length: 41 }, (_, i) => line(at - 20 + i)).join("\n");
    return { ranges: [{ startLine: at - 20, endLine: at + 20, text }] };
  };
  const scan = scanOf({
    excerpts: Object.fromEntries(
      findings.map((f) => [f.fingerprint, stored41(f.location.line ?? 1)]),
    ),
  });
  const [input] = inputsOf(findings, scan);
  if (input === undefined) throw new Error("no unit");
  return input;
}

describe("caps", () => {
  test("excerpts hold 200 lines at most, each cut at 400 characters", () => {
    const { payload } = buildPayload(bigFile(), false);
    const lines = (payload.excerpts ?? []).flatMap((e) => e.text.split("\n"));
    assert.equal(lines.length, PAYLOAD_EXCERPT_MAX_LINES);
    for (const line of lines) assert.ok([...line].length <= PAYLOAD_LINE_MAX_CHARS);
    assert.ok(lines.some((line) => line.endsWith("…[cut]")));
    assert.match(payload.notes.join(" "), /cut to 200 lines/);
  });

  test("the payload is cut to 32,000 characters, excerpts before advisory details", () => {
    const { payload } = buildPayload(bigFile(), false);
    const withAdvisory = {
      ...payload,
      advisories: [{ id: "GHSA-x", summary: "s", details: "keep me" }],
    };
    assert.ok(payloadText(withAdvisory).length > AI_PAYLOAD_MAX_CHARS);
    const fitted = fitPayload(withAdvisory);
    assert.ok(fitted);
    assert.ok(payloadText(fitted).length <= AI_PAYLOAD_MAX_CHARS);
    assert.equal(fitted.advisories[0]?.details, "keep me");
    assert.match(fitted.notes.join(" "), /excerpt lines were left out/);
  });

  test("advisory details go next, then advisories, then the lowest-ranked findings", () => {
    const { payload } = buildPayload(scenario().packageInput, false);
    const advisories = Array.from({ length: 30 }, (_, i) => ({
      id: `GHSA-${i}`,
      summary: "s".repeat(500),
      details: "d".repeat(4000),
    }));
    const fitted = fitPayload({ ...payload, advisories });
    assert.ok(fitted);
    assert.ok(payloadText(fitted).length <= AI_PAYLOAD_MAX_CHARS);
    assert.equal(fitted.advisories.length, 30);
    assert.ok(fitted.advisories.some((a) => a.details === ""));
    assert.match(fitted.notes.join(" "), /advisory details were left out/);
    const huge = { ...payload, advisories: [], findings: Array(400).fill(payload.findings[0]) };
    const cut = fitPayload(huge);
    assert.ok(cut);
    assert.ok(cut.findings.length < 400);
    assert.match(cut.notes.join(" "), /more findings are in this unit/);
  });
});
