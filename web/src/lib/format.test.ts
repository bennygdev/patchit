import assert from "node:assert/strict";
import { test } from "node:test";
import { duration } from "./format.ts";

const at = (seconds: number) => new Date(Date.UTC(2026, 10, 22, 10, 0, seconds)).toISOString();

test("a scan's duration in seconds, then minutes, then hours", () => {
  assert.equal(duration(at(0), at(41)), "41 s");
  assert.equal(duration(at(0), at(68)), "1 min 8 s");
  assert.equal(duration(at(0), at(120)), "2 min");
  assert.equal(duration(at(0), at(12 * 60 + 30)), "12 min");
  assert.equal(duration(at(0), at(65 * 60)), "1 h 5 min");
  assert.equal(duration(at(0), at(120 * 60)), "2 h");
});

test("a finish before the start, from a clock change, reads as no time", () => {
  assert.equal(duration(at(30), at(0)), "0 s");
});
