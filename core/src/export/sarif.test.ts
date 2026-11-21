import assert from "node:assert/strict";
import { test } from "node:test";
import { sarifValidator } from "../../test/fixtures/export/sarif-validator.ts";
import {
  FAKE_LOCAL_PATH,
  FAKE_SECRET,
  fixtureFindings,
  fixtureInput,
  localRepo,
} from "../../test/fixtures/export/scan.ts";
import { secret, stored } from "../../test/fixtures/findings/builders.ts";
import { buildSarifExport, type SarifExport } from "./sarif.ts";
import { messageOf } from "./sarif-results.ts";
import type { SarifResult } from "./sarif-types.ts";

const check = sarifValidator();

function sarif(input = fixtureInput()): SarifExport {
  const out = buildSarifExport(input);
  assert.ok(out.ok, "SARIF export failed");
  const schema = check(JSON.parse(out.value.body));
  assert.deepEqual(schema.errors, [], "official SARIF 2.1.0 schema");
  assert.equal(schema.valid, true);
  return out.value;
}

function resultFor(log: SarifExport, fingerprint: string): SarifResult {
  const found = log.log.runs
    .flatMap((r) => r.results)
    .find((r) => r.partialFingerprints["patchit/v1"] === fingerprint);
  assert.ok(found, "result missing");
  return found;
}

test("the schema check itself refuses broken SARIF", () => {
  const body = JSON.parse(sarif().body);
  body.runs[0].results[0].level = "fatal";
  body.runs[0].results[0].locations[0].physicalLocation.region.startLine = 0;
  assert.equal(check(body).valid, false);
  assert.equal(check({ version: "2.1.0" }).valid, false);
});

test("one run per scanner, named and versioned from the scanner, converted by patchit", () => {
  const { log } = sarif();
  const drivers = log.runs.map((r) => [r.tool.driver.name, r.tool.driver.version]);
  assert.deepEqual(drivers, [
    ["osv-scanner", "2.7.1"],
    ["betterleaks", "1.10.1"],
    ["zizmor", "1.32.0"],
  ]);
  for (const run of log.runs) {
    assert.equal(run.conversion.tool.driver.name, "patchit");
    assert.equal(run.conversion.tool.driver.version, "0.1.0");
    assert.match(run.automationDetails.id, /^patchit\/[a-z-]+\/[0-9a-f-]{36}$/);
    for (const r of run.results) assert.equal(run.tool.driver.rules[r.ruleIndex]?.id, r.ruleId);
  }
});

test("stable rule IDs, levels from severity, and help links", () => {
  const f = fixtureFindings();
  const out = sarif();
  const ids = out.log.runs.map((r) => r.tool.driver.rules.map((rule) => rule.id));
  assert.deepEqual(ids, [
    [
      "package/MAL-2026-1001",
      "package/GHSA-aaaa-bbbb-0001",
      "package/GHSA-aaaa-bbbb-0002",
      "package/GHSA-aaaa-bbbb-0003",
    ],
    ["secret/generic-api-key"],
    ["workflow/template-injection", "workflow/unpinned-uses"],
  ]);
  assert.equal(resultFor(out, f.malicious.fingerprint).level, "error");
  assert.equal(resultFor(out, f.spaced.fingerprint).level, "warning");
  const osv = out.log.runs[0]?.tool.driver.rules[1];
  assert.equal(osv?.helpUri, "https://osv.dev/vulnerability/GHSA-aaaa-bbbb-0001");
  assert.equal(osv?.properties["security-severity"], "8.1");
  const zizmor = out.log.runs[2]?.tool.driver.rules[0];
  assert.equal(zizmor?.helpUri, "https://docs.zizmor.sh/audits/#template-injection");
});

test("relative, encoded paths; packages at line 1; the span when known", () => {
  const f = fixtureFindings();
  const out = sarif();
  const where = (fp: string) => resultFor(out, fp).locations[0].physicalLocation;
  assert.deepEqual(where(f.spaced.fingerprint), {
    artifactLocation: { uri: "web%20app/%231/package-lock.json", uriBaseId: "%SRCROOT%" },
    region: { startLine: 1 },
  });
  assert.deepEqual(where(f.injection.fingerprint).region, { startLine: 10, endLine: 12 });
});

test("suppressions: inSource for markers, external for ignores, none for open findings", () => {
  const f = fixtureFindings();
  const out = sarif();
  const kinds = (fp: string) => resultFor(out, fp).suppressions.map((s) => s.kind);
  assert.deepEqual(kinds(f.kev.fingerprint), []);
  assert.deepEqual(kinds(f.marked.fingerprint), ["inSource"]);
  assert.deepEqual(kinds(f.unpinned.fingerprint), ["inSource"]);
  const external = resultFor(out, f.ignored.fingerprint).suppressions[0];
  assert.equal(external?.kind, "external");
  assert.equal(external?.justification, "False positive: Only used by the test runner.");
  const all = out.log.runs.flatMap((r) =>
    r.results.map((x) => x.partialFingerprints["patchit/v1"]),
  );
  assert.equal(all.includes(f.gone.fingerprint), false, "not-observed findings are left out");
  assert.equal(all.length, 8);
});

test("fingerprints are ours, and stay put when lines move or the scan is exported twice", () => {
  const first = sarif();
  const again = sarif();
  assert.equal(first.body, again.body);
  const moved = sarif(fixtureInput({ lineShift: 40 }));
  const prints = (s: SarifExport) =>
    s.log.runs.flatMap((r) => r.results.map((x) => [x.ruleId, x.partialFingerprints]));
  assert.deepEqual(prints(moved), prints(first));
  assert.notEqual(moved.body, first.body, "the lines themselves did move");
  const f = fixtureFindings();
  assert.equal(
    resultFor(first, f.leaked.fingerprint).partialFingerprints.primaryLocationLineHash,
    `${f.leaked.fingerprint}:1`,
  );
});

test("no secret value, redacted match, absolute path or excerpt anywhere in the file", () => {
  for (const repo of [undefined, localRepo]) {
    const { body } = sarif(fixtureInput(repo === undefined ? {} : { repo }));
    assert.equal(body.includes(FAKE_SECRET), false);
    assert.equal(body.includes("REDACTED"), false);
    assert.equal(body.includes(FAKE_LOCAL_PATH), false);
    for (const key of ['"snippet"', '"contextRegion"', '"text": "apiKey']) {
      assert.equal(body.includes(key), false, key);
    }
    const uris = [...body.matchAll(/"uri": "([^"]*)"/g)].map((m) => m[1] ?? "");
    for (const uri of uris) assert.doesNotMatch(uri, /^(\/|[A-Za-z]:|file:)/);
  }
});

test("an untracked secret file is kept out of git, unless a commit held it", () => {
  const base = stored(secret({ path: ".env", tracked: "untracked" }));
  assert.match(messageOf(base), /Keep the file out of git; rotate it only if/);
  const committed = stored(
    secret({ path: ".env", tracked: "untracked", commits: ["a".repeat(40)] }),
  );
  assert.match(messageOf(committed), /Rotate it, then remove it\.$/);
  const code = stored(secret({ path: "src/app.ts", tracked: "untracked" }));
  assert.match(messageOf(code), /Rotate it/);
});
