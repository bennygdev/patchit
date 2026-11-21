import assert from "node:assert/strict";
import { test } from "node:test";
import { cp } from "../../test/fixtures/prompts/sealed.ts";
import { cmd, cmdOrLeftOut, LEFT_OUT, safeValue, type ValueKind, val } from "./values.ts";

const SHELL = [
  "a;b",
  "a b",
  "$(x)",
  "`x`",
  "a|b",
  "a&b",
  "a>b",
  "a<b",
  "a'b",
  'a"b',
  "a\\b",
  "a\nb",
  "a*b",
];

test("shell syntax fails every pattern that reaches a command", () => {
  const kinds: ValueKind[] = [
    "path",
    "npm",
    "pypi",
    "crate",
    "go",
    "name",
    "version",
    "action",
    "tag",
    "rule",
  ];
  for (const kind of kinds) {
    for (const v of SHELL) assert.equal(safeValue(kind, v), null, `${kind} ${JSON.stringify(v)}`);
  }
});

test("look-alike letters and invisible characters fail the patterns", () => {
  for (const v of [
    `lod${cp(0x0430)}sh`,
    `left${cp(0x200b)}pad`,
    `${cp(0xff4c)}odash`,
    `requ${cp(0x0435)}sts`,
  ]) {
    assert.equal(safeValue("npm", v), null);
    assert.equal(safeValue("pypi", v), null);
    assert.equal(safeValue("name", v), null);
  }
});

test("no value starts like an option, a home folder or a splat, except an npm scope", () => {
  for (const kind of ["path", "name", "version", "go", "crate", "tag"] as const) {
    for (const v of ["-rf", "~/x", "@x"]) assert.equal(safeValue(kind, v), null, `${kind} ${v}`);
  }
  assert.equal(safeValue("npm", "@types/node"), "@types/node");
  assert.equal(safeValue("npm", "@types"), null);
});

test("paths: no dot segments, at most 300 characters; versions at most 100", () => {
  assert.equal(safeValue("path", "apps/web/pnpm-lock.yaml"), "apps/web/pnpm-lock.yaml");
  assert.equal(safeValue("path", ".github/workflows/ci.yml"), ".github/workflows/ci.yml");
  for (const p of ["a/../b", "./a", "a//b", "/a", "a/", "."])
    assert.equal(safeValue("path", p), null, p);
  assert.equal(safeValue("path", "a".repeat(300)), "a".repeat(300));
  assert.equal(safeValue("path", "a".repeat(301)), null);
  assert.equal(safeValue("version", `1.${"0".repeat(98)}`), `1.${"0".repeat(98)}`);
  assert.equal(safeValue("version", `1.${"0".repeat(99)}`), null);
  assert.equal(safeValue("action", "actions/../checkout"), null);
  assert.equal(safeValue("sha", "A".repeat(40)), null);
});

test("cmd builds inline code from checked values, or nothing at all", () => {
  const name = val("npm", "lodash");
  assert.equal(cmd`npm ls ${name}`, "`npm ls lodash`");
  assert.equal(cmd`npm ls ${val("npm", "x;rm -rf ~")}`, null);
  assert.equal(cmdOrLeftOut(null), LEFT_OUT);
});
