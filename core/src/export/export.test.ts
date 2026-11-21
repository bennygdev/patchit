import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureInput, localRepo } from "../../test/fixtures/export/scan.ts";
import { exportFindings } from "./export.ts";
import { exportFilename, slugOf } from "./filename.ts";

test("slugs keep ASCII letters, digits and hyphens only", () => {
  assert.equal(slugOf("harbour-labs/checkout"), "harbour-labs-checkout");
  assert.equal(slugOf("My Project (été)"), "my-project-ete");
  assert.equal(slugOf('a"b\\c\r\nd; filename=x'), "a-b-c-d-filename-x");
  assert.equal(slugOf("日本語"), "repo");
  assert.equal(slugOf(`${"x".repeat(80)}`).length, 60);
});

test("each format gets its name, type and attachment header", () => {
  const at = new Date("2026-11-21T23:59:59Z");
  assert.equal(
    exportFilename("harbour-labs/checkout", at, "sarif"),
    "patchit-harbour-labs-checkout-2026-11-21.sarif",
  );
  const json = exportFindings(fixtureInput({ repo: localRepo }), "json");
  assert.ok(json.ok);
  assert.equal(json.value.filename, "patchit-my-project-ete-2026-11-21.json");
  assert.equal(json.value.contentType, "application/json; charset=utf-8");
  assert.equal(
    json.value.contentDisposition,
    'attachment; filename="patchit-my-project-ete-2026-11-21.json"',
  );
  const sarif = exportFindings(fixtureInput(), "sarif");
  assert.ok(sarif.ok);
  assert.equal(sarif.value.contentType, "application/sarif+json; charset=utf-8");
  assert.equal(JSON.parse(sarif.value.body).version, "2.1.0");
  assert.deepEqual(sarif.value.notes, []);
});
