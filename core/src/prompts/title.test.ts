import assert from "node:assert/strict";
import { test } from "node:test";
import { promptTitle } from "./title.ts";

const npm = (name: string, malicious = false) => ({
  ids: [malicious ? "MAL-2026-1" : "GHSA-1"],
  package: { ecosystem: "npm", name, version: "1.0.0", malicious },
});

test("titles name only values that pass the patterns", () => {
  const pkgUnit = { kind: "package" as const, key: "package:npm:x@1.0.0" };
  assert.equal(promptTitle(pkgUnit, [npm("lodash")]), "Upgrade `lodash` `1.0.0` in `npm`");
  assert.equal(promptTitle(pkgUnit, [npm("evil", true)]), "Remove `evil` (malicious)");
  assert.equal(promptTitle(pkgUnit, [npm("x;id")]), "Upgrade a package `1.0.0` in `npm`");
  const file = (path: string) => ({ kind: "file" as const, key: `file:${path}` });
  assert.equal(promptTitle(file("src/app.ts"), []), "Fix `src/app.ts`");
  assert.equal(promptTitle(file("src/$(id).ts"), []), "Fix a file");
});

test("for providers that train on input, a file unit's title doesn't reveal the path", () => {
  const unit = { kind: "file" as const, key: "file:internal/payroll/keys.ts" };
  assert.equal(promptTitle(unit, [], { hidePath: true }), "Fix a file");
});
