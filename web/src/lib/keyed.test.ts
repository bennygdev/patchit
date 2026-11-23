import assert from "node:assert/strict";
import { test } from "node:test";
import { keyed } from "./keyed.ts";

const keys = <T>(items: readonly T[], keyOf?: (item: T) => string) =>
  keyed(items, keyOf).map((k) => k.key);

test("keys come from the content, with a count on repeats", () => {
  assert.deepEqual(keys(["a", "b", "a", "a"]), ["a", "b", "a#2", "a#3"]);
  assert.deepEqual(
    keyed(["x", "x"]).map((k) => k.item),
    ["x", "x"],
  );
});

test("a repeat never takes a key already in the list", () => {
  assert.deepEqual(keys(["a#2", "a", "a"]), ["a#2", "a", "a#3"]);
  assert.deepEqual(keys(["a", "a", "a#2"]), ["a", "a#2", "a#2#2"]);
  const many = keys(["a", "a#2", "a", "a#3", "a", "a#2"]);
  assert.equal(new Set(many).size, many.length);
});

test("objects are keyed by the function given", () => {
  const parts = [
    { code: true, text: "x" },
    { code: false, text: " and " },
    { code: true, text: "x" },
  ];
  assert.deepEqual(
    keys(parts, (p) => p.text),
    ["x", " and ", "x#2"],
  );
});

test("an empty list has no keys", () => {
  assert.deepEqual(keyed([]), []);
});
