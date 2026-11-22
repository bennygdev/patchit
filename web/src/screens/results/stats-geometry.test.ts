import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { nearest, niceMax, plot } from "./stats-geometry.ts";

const box = { width: 220, height: 100, left: 20, right: 0, top: 0 };

describe("niceMax", () => {
  test("rounds up to 1, 2 or 5 times a power of ten", () => {
    assert.deepEqual(
      [0, 1, 2, 3, 6, 10, 12, 37, 101].map(niceMax),
      [1, 1, 2, 5, 10, 10, 20, 50, 200],
    );
  });
});

describe("plot", () => {
  test("places scans by time and values against a clean maximum", () => {
    const p = plot(
      [
        { at: "2026-11-01T00:00:00Z", value: 4 },
        { at: "2026-11-03T00:00:00Z", value: 10 },
        { at: "2026-11-11T00:00:00Z", value: 0 },
      ],
      box,
    );
    assert.equal(p.max, 10);
    assert.deepEqual(
      p.points.map((q) => [q.x, q.y]),
      [
        [20, 60],
        [60, 0],
        [220, 100],
      ],
    );
    assert.equal(p.line, "M20 60 L60 0 L220 100");
    assert.equal(p.area, "M20 60 L60 0 L220 100 L220 100 L20 100 Z");
  });

  test("one scan sits in the middle, with no area", () => {
    const p = plot([{ at: "2026-11-01T00:00:00Z", value: 0 }], box);
    assert.equal(p.points[0]?.x, 120);
    assert.equal(p.points[0]?.y, 100);
    assert.equal(p.area, "");
  });
});

describe("nearest", () => {
  test("finds the closest point to the pointer", () => {
    const points = [0, 50, 100].map((x) => ({ x, y: 0, value: 0, at: "" }));
    assert.equal(nearest(points, -10), 0);
    assert.equal(nearest(points, 70), 1);
    assert.equal(nearest(points, 90), 2);
    assert.equal(nearest([], 5), 0);
  });
});
