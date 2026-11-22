import assert from "node:assert/strict";
import { test } from "node:test";
import { fingerprintOf } from "../../findings/fingerprint.ts";
import { ANNOTATION_MAX, capped, mergeHits, ROUTE_MAX, toHit } from "./findings.ts";
import type { ZizmorLocation, ZizmorResult } from "./json.ts";

const ctx = { scanRoot: "/scan/r", platform: "linux", version: "v1.32.0" } as const;

function at(o: Partial<ZizmorLocation> = {}): ZizmorLocation {
  return {
    path: "/scan/r/.github/workflows/ci.yml",
    annotation: "here",
    route: [{ Key: "jobs" }, { Key: "build" }],
    kind: "Primary",
    line: 5,
    endLine: 6,
    ...o,
  };
}

function result(o: Partial<ZizmorResult> = {}): ZizmorResult {
  return {
    ruleId: "unpinned-uses",
    desc: "unpinned action reference",
    url: "https://docs.zizmor.sh/audits/#unpinned-uses",
    confidence: "High",
    severity: "High",
    locations: [at()],
    ...o,
  };
}

test("a hostile job name is kept as data, capped for display, and whole in the fingerprint", () => {
  const name = `${"x".repeat(5000)}${String.fromCodePoint(0x202e)}`;
  const hit = toHit(result({ locations: [at({ route: [{ Key: "jobs" }, { Key: name }] })] }), ctx);
  assert.ok(hit !== null);
  assert.equal(hit.finding.workflow.route?.length, ROUTE_MAX);
  const whole = fingerprintOf({
    kind: "workflow",
    ruleId: "unpinned-uses",
    path: ".github/workflows/ci.yml",
    anchor: `jobs/${name}`,
  });
  assert.deepEqual(whole, { ok: true, value: hit.finding.fingerprint });
});

test("long texts are capped without splitting a character", () => {
  const long = toHit(
    result({ desc: "d".repeat(900), locations: [at({ annotation: "a".repeat(900) })] }),
    ctx,
  );
  assert.equal(long?.finding.title.length, 200);
  assert.equal(long?.finding.workflow.annotation.length, ANNOTATION_MAX);
  const emoji = String.fromCodePoint(0x1f308);
  const cut = capped(`a${emoji.repeat(10)}`, 4);
  assert.equal(cut, `a${emoji}…`);
  assert.equal(toHit(result({ desc: "  " }), ctx)?.finding.title, "unpinned-uses");
});

test("titles start with a capital", () => {
  const hit = toHit(result({ desc: "overly broad permissions" }), ctx);
  assert.equal(hit?.finding.title, "Overly broad permissions");
});

test("no route anchors on the start line, and the route field is null", () => {
  const hit = toHit(result({ locations: [at({ route: [] })] }), ctx);
  const want = fingerprintOf({
    kind: "workflow",
    ruleId: "unpinned-uses",
    path: ".github/workflows/ci.yml",
    anchor: "5",
  });
  assert.deepEqual(
    [hit?.finding.workflow.route, hit?.finding.fingerprint],
    [null, want.ok && want.value],
  );
});

test("results outside the scan root, or with no file, are dropped", () => {
  for (const path of [
    "/elsewhere/ci.yml",
    "/scan/r/../x/ci.yml",
    null,
    `/scan/r/${"a/".repeat(600)}x.yml`,
  ]) {
    assert.equal(toHit(result({ locations: [at({ path })] }), ctx), null, String(path));
  }
});

test("the primary location wins; spans cover every location in the same file", () => {
  const hit = toHit(
    result({
      locations: [
        at({ kind: "Hidden", line: 1, endLine: 9 }),
        at({ kind: "Primary", line: 4, endLine: 4, route: [{ Key: "on" }] }),
        at({ kind: "Related", path: "/scan/r/action.yml", line: 2, endLine: 2 }),
        at({ kind: "Related", line: 4, endLine: 4 }),
      ],
    }),
    ctx,
  );
  assert.equal(hit?.finding.workflow.route, "on");
  assert.deepEqual(hit?.finding.location, {
    path: ".github/workflows/ci.yml",
    line: 4,
    endLine: 4,
  });
  assert.deepEqual(hit?.spans, [
    { line: 1, endLine: 9 },
    { line: 4, endLine: 4 },
  ]);
});

test("the docs link is kept only when it's zizmor's own", () => {
  assert.equal(toHit(result({ url: "https://evil.example/x" }), ctx)?.docsUrl, null);
  assert.equal(toHit(result({ url: "javascript:alert(1)" }), ctx)?.docsUrl, null);
});

test("merging keeps the higher severity and both spans", () => {
  const low = toHit(result({ severity: "Low", locations: [at({ line: 5, endLine: 5 })] }), ctx);
  const high = toHit(result({ locations: [at({ line: 7, endLine: 8 })] }), ctx);
  assert.ok(low !== null && high !== null);
  assert.equal(low.finding.fingerprint, high.finding.fingerprint);
  const [merged, ...rest] = mergeHits([low, high]);
  assert.deepEqual(rest, []);
  assert.equal(merged?.finding.workflow.severity, "high");
  assert.deepEqual(merged?.spans, [
    { line: 5, endLine: 5 },
    { line: 7, endLine: 8 },
  ]);
});
