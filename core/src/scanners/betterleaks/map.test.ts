import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  bytesOf,
  FIRST_COMMIT,
  FIXTURE_ROOT,
  loadReport,
  SECOND_COMMIT,
} from "../../../test/fixtures/betterleaks/reports.ts";
import { fingerprintOf } from "../../findings/fingerprint.ts";
import { mapHits, type PlacedHit } from "./map.ts";
import { historyPath, treePath } from "./paths.ts";
import { type BetterleaksHit, parseReport } from "./report.ts";

function hitsOf(name: "dir-report.json" | "git-report.json"): BetterleaksHit[] {
  const parsed = parseReport(bytesOf(loadReport(name)));
  if (!parsed.ok) throw new Error(parsed.problem);
  return parsed.hits;
}

function placedTree(hits: BetterleaksHit[]): PlacedHit[] {
  return hits.map((hit) => {
    const where = treePath(hit.file, FIXTURE_ROOT, process.platform);
    if (where === null) throw new Error("fixture path outside the root");
    return { hit, path: where.path, source: "" };
  });
}

const lines = new Map([["allowed.js", new Map([[1, 'const sample = "x"; // gitleaks:allow']])]]);

describe("mapHits for the working tree", async () => {
  const read: string[] = [];
  const mapped = await mapHits(placedTree(hitsOf("dir-report.json")), {
    lane: "betterleaks",
    version: "1.10.1",
    tracked: (path) => (path === ".env" ? "untracked" : "tracked"),
    readLines: async (path, wanted) => {
      read.push(`${path}:${[...wanted].join(",")}`);
      return lines.get(path) ?? new Map();
    },
  });
  const byPath = new Map(mapped.findings.map((f) => [f.location.path, f]));

  test("maps every result to a secret finding", () => {
    assert.equal(mapped.dropped, 0);
    assert.deepEqual([...byPath.keys()].sort(), [".env", "allowed.js", "app.js", "config/aws.ini"]);
    const app = byPath.get("app.js");
    assert.equal(app?.kind, "secret");
    if (app?.kind !== "secret") return;
    assert.deepEqual(app.location, { path: "app.js", line: 2, endLine: 2 });
    assert.equal(app.title, "GitHub personal access token");
    assert.ok(app.secret.description.startsWith("Uncovered a GitHub Personal Access Token"));
    assert.deepEqual(app.secret, {
      ruleId: "github-pat",
      description: app.secret.description,
      redactedMatch: "REDACTED",
      tracked: "tracked",
      commits: [],
    });
    assert.deepEqual(app.lanes, ["betterleaks"]);
    assert.deepEqual(app.ids, ["github-pat"]);
    assert.equal(app.severity.score, 9);
    const expected = fingerprintOf({
      kind: "secret",
      ruleId: "github-pat",
      path: "app.js",
      redactedMatch: "REDACTED",
      occurrence: 0,
    });
    assert.ok(expected.ok);
    assert.equal(app.fingerprint, expected.value);
  });

  test("an untracked file ranks low", () => {
    const env = byPath.get(".env");
    assert.equal(env?.kind === "secret" ? env.secret.tracked : null, "untracked");
    assert.equal(env?.severity.score, 1);
  });

  test("marks the allow comment's line, reading only start lines", () => {
    assert.deepEqual(byPath.get("allowed.js")?.suppressedInCode, {
      marker: "gitleaks:allow",
      path: "allowed.js",
      line: 1,
    });
    assert.equal(byPath.get("app.js")?.suppressedInCode, null);
    assert.deepEqual(read.sort(), [".env:1", "allowed.js:1", "app.js:2", "config/aws.ini:2"]);
  });

  test("keeps no line text", () => {
    assert.equal(JSON.stringify(mapped).includes("const sample"), false);
  });
});

describe("mapHits for history", async () => {
  const hits = hitsOf("git-report.json");
  // The same secret again in a later commit: one finding, both commits listed
  const app = hits.find((h) => h.file === "app.js");
  assert.ok(app !== undefined);
  const again: BetterleaksHit = {
    ...app,
    commit: SECOND_COMMIT,
    date: "2026-11-21T09:30:00.000Z",
    startLine: 5,
    endLine: 5,
  };
  const placed = [...hits, again].map((hit) => {
    const path = historyPath(hit.file);
    if (path === null || hit.commit === null) throw new Error("bad fixture");
    return { hit, path, source: hit.commit };
  });
  const mapped = await mapHits(placed, {
    lane: "betterleaks-history",
    version: "1.10.1",
    tracked: () => "history",
    readLines: null,
  });

  test("finds the deleted file, with its commit and date", () => {
    const old = mapped.findings.find((f) => f.location.path === "old.js");
    assert.equal(old?.kind, "secret");
    if (old?.kind !== "secret") return;
    assert.deepEqual(old.secret.commits, [FIRST_COMMIT]);
    assert.equal(old.secret.tracked, "history");
    assert.equal(old.severity.score, 7);
    assert.equal(old.suppressedInCode, null);
    assert.equal(mapped.commitDates[FIRST_COMMIT], "2026-11-20T09:00:00.000Z");
  });

  test("merges one secret across commits, placed at its newest commit", () => {
    const appFindings = mapped.findings.filter((f) => f.location.path === "app.js");
    assert.equal(appFindings.length, 1);
    const merged = appFindings[0];
    assert.equal(merged?.kind, "secret");
    if (merged?.kind !== "secret") return;
    assert.deepEqual(merged.secret.commits.sort(), [FIRST_COMMIT, SECOND_COMMIT]);
    assert.equal(merged.location.line, 5);
  });
});

describe("mapHits drops what it can't store", () => {
  test("a result whose finding fails the schema is counted, not kept", async () => {
    const [hit] = hitsOf("dir-report.json");
    assert.ok(hit !== undefined);
    const mapped = await mapHits(
      [{ hit: { ...hit, match: "no marker" }, path: "a.js", source: "" }],
      {
        lane: "betterleaks",
        version: "1.10.1",
        tracked: () => "tracked",
        readLines: null,
      },
    );
    assert.deepEqual(mapped, { findings: [], commitDates: {}, dropped: 1 });
  });

  test("a very long match is stored as the marker alone", async () => {
    const [hit] = hitsOf("dir-report.json");
    assert.ok(hit !== undefined);
    const match = `key = "REDACTED" ${"x".repeat(2000)}`;
    const mapped = await mapHits([{ hit: { ...hit, match }, path: "a.js", source: "" }], {
      lane: "betterleaks",
      version: "1.10.1",
      tracked: () => "tracked",
      readLines: null,
    });
    const [only] = mapped.findings;
    assert.equal(only?.kind === "secret" ? only.secret.redactedMatch : null, "REDACTED");
  });
});
