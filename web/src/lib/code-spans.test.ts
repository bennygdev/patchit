import assert from "node:assert/strict";
import { test } from "node:test";
import { codeParts, plainText } from "./code-spans.ts";

test("splits backtick spans out as code", () => {
  assert.deepEqual(codeParts("Code Injection via `_.template` imports"), [
    { code: false, text: "Code Injection via " },
    { code: true, text: "_.template" },
    { code: false, text: " imports" },
  ]);
  assert.deepEqual(codeParts("`lodash` and `minimist`"), [
    { code: true, text: "lodash" },
    { code: false, text: " and " },
    { code: true, text: "minimist" },
  ]);
});

test("plain text, and an unpaired backtick, stay as typed", () => {
  assert.deepEqual(codeParts("Prototype Pollution in minimist"), [
    { code: false, text: "Prototype Pollution in minimist" },
  ]);
  assert.deepEqual(codeParts("a `b` c `d"), [
    { code: false, text: "a " },
    { code: true, text: "b" },
    { code: false, text: " c `d" },
  ]);
  assert.deepEqual(codeParts("<b>`x`</b>"), [
    { code: false, text: "<b>" },
    { code: true, text: "x" },
    { code: false, text: "</b>" },
  ]);
});

test("labels drop the backticks", () => {
  assert.equal(plainText("Code Injection via `_.template`"), "Code Injection via _.template");
});
