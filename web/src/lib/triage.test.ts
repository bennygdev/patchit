import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Tier } from "@patchit/core/api/common";
import {
  gaugePosition,
  ladderCells,
  lineWord,
  movedNote,
  stripLabel,
  stubWord,
  tierSegments,
  triageSegments,
} from "./triage.ts";

const open = (tier: Tier, n: number) =>
  Array.from({ length: n }, (_, i) => ({ tier, rank: i + 1 }) as const);

describe("tierSegments", () => {
  test("a summary's tier counts make the same segments as its findings would", () => {
    const counts = { malicious: 1, kev: 1, leaked_secret: 2, likely_exploited: 3, other: 3 };
    const findings = Object.entries(counts).flatMap(([tier, n]) => open(tier as Tier, n));
    assert.deepEqual(tierSegments(counts), triageSegments(findings));
    assert.deepEqual(tierSegments({ malicious: 0, other: 0 }), []);
  });

  test("the strip's label names every tier's count in tier order", () => {
    const segments = tierSegments({ other: 5, leaked_secret: 1, kev: 2 });
    assert.equal(stripLabel(segments), "8 open: 2 known exploited, 1 leaked secret, 5 other");
  });
});

describe("triageSegments", () => {
  test("counts open findings per tier in tier order and shares the width out by count", () => {
    const findings = [
      ...open("other", 3),
      ...open("malicious", 1),
      ...open("likely_exploited", 3),
      ...open("kev", 1),
      ...open("leaked_secret", 2),
    ];
    assert.deepEqual(triageSegments(findings), [
      { tier: "malicious", count: 1, grow: 2 },
      { tier: "kev", count: 1, grow: 2 },
      { tier: "leaked_secret", count: 2, grow: 5 },
      { tier: "likely_exploited", count: 3, grow: 7 },
      { tier: "other", count: 3, grow: 7 },
    ]);
  });

  test("leaves out empty tiers and findings with no rank, and never shrinks a tier to nothing", () => {
    const findings = [...open("kev", 1), ...open("other", 200), { tier: "malicious", rank: null }];
    assert.deepEqual(triageSegments(findings as never), [
      { tier: "kev", count: 1, grow: 1 },
      { tier: "other", count: 200, grow: 24 },
    ]);
    assert.deepEqual(triageSegments([]), []);
  });
});

describe("gaugePosition", () => {
  test("puts 0.1% at the left end, the 5% line in the middle and 100% at the right", () => {
    assert.equal(gaugePosition(0.001), 0);
    assert.equal(gaugePosition(0.05), 50);
    assert.equal(gaugePosition(1), 100);
  });

  test("spaces scores on a log scale either side of the line, clamped at both ends", () => {
    assert.equal(gaugePosition(0.01), 29.4);
    assert.equal(gaugePosition(0.41), 85.1);
    assert.equal(gaugePosition(0), 0);
    assert.equal(gaugePosition(0.0004), 0);
    const steps = [0.002, 0.01, 0.049, 0.051, 0.2, 0.9].map(gaugePosition);
    assert.deepEqual(
      steps,
      [...steps].sort((a, b) => a - b),
    );
    assert.ok((steps[2] ?? 0) < 50 && (steps[3] ?? 0) > 50);
  });
});

describe("ladderCells", () => {
  test("fills one cell per point, rounded, within 0 to 10", () => {
    const filled = (score: number | null) => ladderCells(score).filter((c) => c.filled).length;
    assert.equal(ladderCells(9.8).length, 10);
    assert.deepEqual([filled(9.8), filled(7.5), filled(7.4), filled(0.2)], [10, 8, 7, 0]);
    assert.deepEqual([filled(null), filled(12), filled(-1)], [0, 10, 0]);
    assert.deepEqual(
      ladderCells(3)
        .slice(2, 4)
        .map((c) => [c.point, c.filled]),
      [
        [3, true],
        [4, false],
      ],
    );
  });
});

describe("movedNote", () => {
  const change = (from: [Tier, number | null], to: [Tier, number | null], text: string) => ({
    text,
    from: { tier: from[0], epss: from[1] },
    to: { tier: to[0], epss: to[1] },
  });

  test("a better tier is up, a worse one down, and within a tier the EPSS move decides", () => {
    assert.deepEqual(
      movedNote(
        change(
          ["likely_exploited", 0.38],
          ["kev", 0.41],
          "Rank changed: added to KEV on 2026-11-19",
        ),
      ),
      { direction: "up", text: "Moved up: added to KEV on 2026-11-19" },
    );
    assert.equal(
      movedNote(change(["kev", 0.4], ["other", 0.4], "Rank changed: removed from KEV")).direction,
      "down",
    );
    assert.equal(
      movedNote(change(["other", 0.031], ["other", 0.001], "Rank changed: EPSS 3% → 0.1%"))
        .direction,
      "down",
    );
  });

  test("keeps a note without the usual prefix whole", () => {
    assert.equal(
      movedNote(change(["other", 0.02], ["likely_exploited", 0.09], "EPSS 2% → 9%")).text,
      "Moved up: EPSS 2% → 9%",
    );
  });
});

test("stub and line words: EPSS on the likely-exploited stub, plurals on the line", () => {
  assert.equal(stubWord("likely_exploited", 0.087), "EPSS 8%");
  assert.equal(stubWord("likely_exploited", null), "likely exploited");
  assert.equal(stubWord("kev", 0.4), "exploited");
  assert.deepEqual(
    [lineWord("leaked_secret", 1), lineWord("leaked_secret", 2), lineWord("other", 5)],
    ["leaked secret", "leaked secrets", "other"],
  );
});
