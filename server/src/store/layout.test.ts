import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { ids } from "../../test/fixtures/store/examples.ts";
import { inRoot, isStoreId, repoFileRel, scanFileRel, scanIdFromName } from "./layout.ts";

const hostile = [
  "..",
  "../x",
  "..\\x",
  "/etc/passwd",
  "C:\\Windows",
  `${ids.repo}/../..`,
  ids.repo.toUpperCase(),
  `${ids.repo} `,
  "",
  "con",
];

test("only lower-case UUIDs become file names", () => {
  assert.ok(isStoreId(ids.repo));
  for (const id of hostile) {
    assert.equal(isStoreId(id), false, id);
    assert.equal(repoFileRel(id, "repo.json"), null, id);
    assert.equal(scanFileRel(ids.repo, id), null, id);
    assert.equal(scanFileRel(id, ids.scan), null, id);
  }
  assert.equal(scanFileRel(ids.repo, ids.scan), `repos/${ids.repo}/scans/${ids.scan}.json`);
});

test("scan file names map back to IDs, and nothing else in the folder does", () => {
  assert.equal(scanIdFromName(`${ids.scan}.json`), ids.scan);
  for (const name of [
    `${ids.scan}.json.0123456789ab.tmp`,
    `${ids.scan}.json.corrupt-20261121T000000000Z`,
    "../x.json",
    `${ids.scan.toUpperCase()}.json`,
  ]) {
    assert.equal(scanIdFromName(name), null, name);
  }
});

test("nothing resolves outside the data folder", () => {
  const root = join("tmp", "data");
  assert.equal(inRoot(root, "../outside.json"), null);
  assert.equal(inRoot(root, "repos/../../outside.json"), null);
  assert.equal(inRoot(root, "."), null);
  assert.ok(inRoot(root, "repos/x/repo.json")?.endsWith(join("repos", "x", "repo.json")));
});
