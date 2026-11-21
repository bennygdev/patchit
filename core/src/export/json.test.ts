import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FAKE_LOCAL_PATH,
  FAKE_SECRET,
  fixtureFindings,
  fixtureInput,
  localRepo,
} from "../../test/fixtures/export/scan.ts";
import { exportFindings } from "./export.ts";
import type { ExportInput } from "./input.ts";
import { buildJsonExport } from "./json.ts";
import { type FindingsExport, findingsExport } from "./json-shape.ts";

function json(input: ExportInput = fixtureInput()): FindingsExport {
  const out = buildJsonExport(input);
  assert.ok(out.ok, "JSON export failed");
  assert.equal(findingsExport.safeParse(JSON.parse(JSON.stringify(out.value))).success, true);
  return out.value;
}

test("the versioned schema, with every tab, rank, tier, why, lifecycle and triage", () => {
  const f = fixtureFindings();
  const out = json();
  assert.equal(out.schema, "patchit-findings/1");
  assert.equal(out.generatedAt, "2026-11-21T09:30:00.000Z");
  assert.equal(out.findings.length, 9);
  const by = (fp: string) => out.findings.find((x) => x.fingerprint === fp);
  assert.deepEqual(
    [by(f.malicious.fingerprint)?.rank, by(f.malicious.fingerprint)?.tier],
    [1, "malicious"],
  );
  // Its ignore lapsed when it joined KEV, so it's open again, the ignore kept but inactive
  assert.equal(by(f.kev.fingerprint)?.reopenReason, "tier_rose");
  assert.equal(by(f.kev.fingerprint)?.ignore?.active, false);
  assert.ok((by(f.kev.fingerprint)?.why.length ?? 0) > 0);
  assert.equal(by(f.ignored.fingerprint)?.triage, "ignored");
  assert.equal(by(f.ignored.fingerprint)?.ignore?.reason, "false_positive");
  assert.equal(by(f.marked.fingerprint)?.triage, "suppressed");
  assert.equal(by(f.marked.fingerprint)?.suppressedInCode?.marker, "gitleaks:allow");
  assert.equal(by(f.gone.fingerprint)?.lifecycle, "not_observed");
  assert.equal(by(f.gone.fingerprint)?.rank, null);
  assert.deepEqual(out.data.threatAvailable, { kev: true, epss: true });
  assert.deepEqual(
    out.scan.lanes.map((l) => [l.scanner, l.version]),
    [
      ["osv-scanner", "2.7.1"],
      ["betterleaks", "1.10.1"],
      ["betterleaks", "1.10.1"],
      ["zizmor", "1.32.0"],
    ],
  );
});

test("AI explanations ride along on their unit, marked untrusted", () => {
  const out = json();
  const explained = out.units.filter((u) => u.ai !== null);
  assert.equal(explained.length, 1);
  assert.equal(explained[0]?.ai?.untrusted, true);
  assert.equal(explained[0]?.unitId, out.units[0]?.unitId);
});

test("the schema refuses an export that drops the untrusted mark or adds a field", () => {
  const out = json();
  const unit = out.units[0];
  assert.ok(unit?.ai);
  const unmarked = { ...out, units: [{ ...unit, ai: { ...unit.ai, untrusted: false } }] };
  assert.equal(findingsExport.safeParse(unmarked).success, false);
  assert.equal(findingsExport.safeParse({ ...out, extra: 1 }).success, false);
  assert.equal(findingsExport.safeParse({ ...out, schema: "patchit-findings/2" }).success, false);
});

test("no secret value, redacted match or local folder path in the file", () => {
  for (const repo of [undefined, localRepo]) {
    const out = exportFindings(fixtureInput(repo === undefined ? {} : { repo }), "json");
    assert.ok(out.ok);
    const body = out.value.body;
    assert.equal(body.includes(FAKE_SECRET), false);
    assert.equal(body.includes("REDACTED"), false);
    assert.equal(body.includes(FAKE_LOCAL_PATH), false);
    assert.equal(body.includes('"excerpt"'), false);
  }
});

test("a finding that breaks the schema is reported, not written", () => {
  const input = fixtureInput();
  const first = input.read.findings[0];
  assert.ok(first);
  const broken = { ...first, finding: { ...first.finding, title: "" } };
  const out = buildJsonExport({ ...input, read: { ...input.read, findings: [broken] } });
  assert.equal(out.ok, false);
  assert.match(out.ok ? "" : out.error, /findings\.0\.title/);
});
