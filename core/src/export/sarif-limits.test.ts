import assert from "node:assert/strict";
import { test } from "node:test";
import { sarifValidator } from "../../test/fixtures/export/sarif-validator.ts";
import { fixtureInput } from "../../test/fixtures/export/scan.ts";
import { pkg, stored } from "../../test/fixtures/findings/builders.ts";
import type { ExportInput } from "./input.ts";
import { buildSarifExport, GITHUB_LIMITS, type SarifExport, type SarifLimits } from "./sarif.ts";

const check = sarifValidator();

// Forty more package findings, CVSS 0.5 to 9.5 in a shuffled order
function crowded(): ExportInput {
  const extra = Array.from({ length: 40 }, (_, i) => {
    const n = (i * 17) % 40;
    return stored(
      pkg({ name: `dep-${n}`, recordIds: [`GHSA-cccc-dddd-${1000 + n}`], cvss: 0.5 + n / 4 }),
    );
  });
  return fixtureInput({ extra });
}

function build(input: ExportInput, limits: Partial<SarifLimits>): SarifExport {
  const out = buildSarifExport(input, { ...GITHUB_LIMITS, ...limits });
  assert.ok(out.ok, "SARIF export failed");
  assert.deepEqual(check(JSON.parse(out.value.body)).errors, []);
  return out.value;
}

const openRanks = (s: SarifExport, run: number): unknown[] =>
  (s.log.runs[run]?.results ?? []).map((r) => r.properties.patchit.rank);

test("past the per-run limit, the best-ranked results are kept and the run says so", () => {
  const input = crowded();
  const out = build(input, { resultsPerRun: 5 });
  const osv = out.log.runs[0];
  assert.equal(osv?.results.length, 5);
  const wanted = input.read.findings
    .filter((e) => e.finding.scanner.name === "osv-scanner" && e.tab !== "fixed")
    .slice(0, 5)
    .map((e) => e.rank);
  assert.deepEqual(openRanks(out, 0), wanted);
  assert.deepEqual(wanted, [1, 2, 4, 5, 6], "rank 3 is the leaked secret, in its own run");
  assert.deepEqual(osv?.properties.patchit.trimmed, {
    total: 44,
    kept: 5,
    resultsPerRun: true,
    fileSize: false,
    message:
      "patchit kept the 5 best-ranked of 44 osv-scanner results: GitHub accepts at most 5 per run.",
  });
  assert.equal(osv?.invocations[0].toolExecutionNotifications[0]?.level, "warning");
  assert.equal(out.log.runs[1]?.properties.patchit.trimmed, null, "other runs are untouched");
  assert.equal(out.notes.length, 1);
});

test("past the size limit, the lowest-ranked results go first until the file fits", () => {
  const input = crowded();
  const full = build(input, {});
  const limit = Math.floor(full.gzipBytes * 0.8);
  const out = build(input, { gzipBytes: limit });
  assert.ok(out.gzipBytes <= limit);
  const kept = out.log.runs.reduce((n, r) => n + r.results.length, 0);
  const all = full.log.runs.reduce((n, r) => n + r.results.length, 0);
  assert.ok(kept < all && kept > 0);
  const osvRanks = openRanks(out, 0);
  assert.deepEqual(osvRanks, openRanks(full, 0).slice(0, osvRanks.length));
  const ranks = (s: SarifExport) =>
    s.log.runs.flatMap((_, i) => openRanks(s, i).filter((r) => r !== null)).map(Number);
  const keptRanks = new Set(ranks(out));
  const dropped = ranks(full).filter((r) => !keptRanks.has(r));
  assert.ok(
    Math.max(...keptRanks) < Math.min(...dropped),
    "every kept rank beats every dropped one",
  );
  assert.equal(out.log.runs[0]?.properties.patchit.trimmed?.fileSize, true);
  assert.match(out.notes[0] ?? "", /gzipped/);
});

test("a limit too small for even an empty file is refused, not ignored", () => {
  const out = buildSarifExport(fixtureInput(), { ...GITHUB_LIMITS, gzipBytes: 100 });
  assert.equal(out.ok, false);
});

test("too many runs: the extra ones are left out, and the file says so", () => {
  const out = build(fixtureInput(), { runsPerFile: 2 });
  assert.deepEqual(
    out.log.runs.map((r) => r.tool.driver.name),
    ["osv-scanner", "betterleaks"],
  );
  assert.deepEqual(out.log.properties?.patchit.droppedRuns, ["zizmor"]);
});

test("GitHub shows only its top results; a larger run carries a note", () => {
  const out = build(crowded(), { shownPerRun: 10 });
  const notes = out.log.runs[0]?.invocations[0].toolExecutionNotifications ?? [];
  assert.deepEqual(
    notes.map((n) => n.level),
    ["note"],
  );
  assert.deepEqual(out.notes, []);
});
