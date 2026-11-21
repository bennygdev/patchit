import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CaptureOs,
  captured,
  capturePlatform,
  captureRoot,
  PLANTED,
  ranCapture,
  ranWith,
  repoDir,
} from "../../../test/fixtures/zizmor/captures.ts";
import { listZizmorInputs } from "./inputs.ts";
import { NONE_PARSED, type ReadContext, readZizmorRun, type ZizmorLane } from "./read.ts";

function ctx(os: CaptureOs, name: string): ReadContext {
  return {
    scanRoot: captureRoot(os, name),
    platform: capturePlatform(os),
    version: "v1.32.0",
    // The captures' roots don't exist here, so the walk reads the same repo from the fixtures
    listInputs: (_root, mode) => listZizmorInputs(repoDir(name), mode),
  };
}

function done(lane: ZizmorLane): Extract<ZizmorLane, { state: "done" }> {
  assert.equal(lane.state, "done");
  if (lane.state !== "done") throw new Error("unreachable");
  return lane;
}

const summary = (lane: ZizmorLane) =>
  done(lane).hits.map(({ finding: f }) => [
    f.workflow.ruleId,
    f.location.path,
    f.location.line,
    f.workflow.route,
    f.workflow.severity,
    f.workflow.confidence,
  ]);

const BAD = [
  ["artipacked", ".github/workflows/bad.yml", 12, "jobs/build/steps/0", "medium", "low"],
  // The pedantic persona: write-all for the whole workflow, at its first line (no route)
  ["excessive-permissions", ".github/workflows/bad.yml", 1, null, "medium", "medium"],
  [
    "excessive-permissions",
    ".github/workflows/bad.yml",
    9,
    "jobs/build/permissions",
    "high",
    "high",
  ],
  [
    "dangerous-triggers",
    ".github/workflows/bad.yml",
    3,
    "on/pull_request_target",
    "high",
    "medium",
  ],
  ["template-injection", ".github/workflows/bad.yml", 14, "jobs/build/steps/1/run", "high", "high"],
  ["unpinned-uses", ".github/workflows/bad.yml", 12, "jobs/build/steps/0/uses", "high", "high"],
  ["unpinned-uses", ".github/workflows/bad.yml", 15, "jobs/build/steps/2/uses", "high", "high"],
  ["anonymous-definition", ".github/workflows/bad.yml", 7, "jobs/build", "informational", "high"],
  ["concurrency-limits", ".github/workflows/bad.yml", 2, "on", "low", "high"],
];

for (const os of ["linux", "windows"] as const) {
  test(`${os}: the bad workflow gives the nine findings, with 1-based lines and routes`, async () => {
    const lane = done(await readZizmorRun(ranCapture(os, "bad"), ctx(os, "bad")));
    assert.deepEqual(summary(lane), BAD);
    assert.equal(lane.highest, "high");
    assert.equal(lane.dropped, 0);
    assert.deepEqual(lane.notParsed, { paths: [], unnamed: 0 });
    const first = lane.hits[0];
    assert.equal(first?.docsUrl, "https://docs.zizmor.sh/audits/#artipacked");
    assert.equal(first?.finding.scanner.version, "1.32.0");
    assert.equal(first?.finding.severity.score, 4.0);
  });

  test(`${os}: no raw workflow text survives reading`, async () => {
    const out = captured(os, "bad");
    assert.ok(PLANTED.slice(0, 1).every((p) => out.stdout.includes(p)));
    const lane = await readZizmorRun(ranCapture(os, "bad"), ctx(os, "bad"));
    const text = JSON.stringify(lane);
    for (const planted of PLANTED) assert.ok(!text.includes(planted), planted);
    for (const raw of ["github.event.issue.title", "aquasecurity/trivy-action", "zizmor: ignore"]) {
      assert.ok(!text.includes(raw), raw);
    }
  });

  test(`${os}: a broken file next to good ones is listed, and the rest is read`, async () => {
    const lane = done(await readZizmorRun(ranCapture(os, "mixed"), ctx(os, "mixed")));
    assert.deepEqual(lane.notParsed, {
      paths: [".github/workflows/broken.yml", ".github/workflows/not-a-workflow.yml"],
      unnamed: 0,
    });
    assert.deepEqual(
      lane.hits.map((h) => [h.finding.workflow.ruleId, h.finding.location.path]),
      [
        ["dependabot-cooldown", ".github/dependabot.yml"],
        ["unpinned-uses", ".github/workflows/good.yml"],
        ["anonymous-definition", ".github/workflows/good.yml"],
        ["concurrency-limits", ".github/workflows/good.yml"],
        ["template-injection", ".github/workflows/twice.yml"],
        ["anonymous-definition", ".github/workflows/twice.yml"],
        ["concurrency-limits", ".github/workflows/twice.yml"],
        ["unpinned-uses", "actions/setup/action.yml"],
        ["unpinned-uses", "sub/.github/workflows/nested.yml"],
        ["anonymous-definition", "sub/.github/workflows/nested.yml"],
        ["concurrency-limits", "sub/.github/workflows/nested.yml"],
      ],
    );
    assert.ok(!JSON.stringify(lane).includes(PLANTED[2]));
  });

  test(`${os}: a repo whose only workflow is broken is not checked, with the file named`, async () => {
    const lane = await readZizmorRun(ranCapture(os, "unparsed"), ctx(os, "unparsed"));
    assert.deepEqual(lane, {
      state: "not_checked",
      reason: NONE_PARSED,
      notParsed: { paths: [".github/workflows/broken.yml"], unnamed: 0 },
      nothingToScan: false,
    });
  });
}

test("the planted config, when zizmor obeys it, hides all six: why --no-config is passed", async () => {
  const obeyed = done(
    await readZizmorRun(ranCapture("linux", "planted-obeyed"), ctx("linux", "bad")),
  );
  assert.deepEqual([obeyed.hits, obeyed.highest], [[], null]);
});

test("the same findings on Linux and Windows have the same fingerprints", async () => {
  const fingerprints = async (os: CaptureOs) =>
    done(await readZizmorRun(ranCapture(os, "bad"), ctx(os, "bad"))).hits.map(
      (h) => h.finding.fingerprint,
    );
  assert.deepEqual(await fingerprints("linux"), await fingerprints("windows"));
});

test("a Git root is collected by its own rules, so a nested workflow isn't expected", async () => {
  const lane = done(
    await readZizmorRun(ranCapture("linux", "mixed-git"), ctx("linux", "mixed-git")),
  );
  assert.deepEqual(lane.notParsed.paths, [
    ".github/workflows/broken.yml",
    ".github/workflows/not-a-workflow.yml",
  ]);
  assert.ok(lane.hits.every((h) => !h.finding.location.path.startsWith("sub/")));
  const unparsed = await readZizmorRun(
    ranCapture("linux", "unparsed-git"),
    ctx("linux", "unparsed-git"),
  );
  assert.equal(unparsed.state, "not_checked");
});

test("a repo with no workflows is not checked, and nothing is listed", async () => {
  const lane = await readZizmorRun(ranCapture("linux", "empty"), ctx("linux", "empty"));
  assert.deepEqual(lane, {
    state: "not_checked",
    reason: "no workflows, actions, Dependabot or pre-commit files",
    notParsed: { paths: [], unnamed: 0 },
    nothingToScan: true,
  });
});

test("two results on one route are one finding that keeps both results' lines", async () => {
  const lane = done(await readZizmorRun(ranCapture("linux", "mixed"), ctx("linux", "mixed")));
  const twice = lane.hits.filter(
    (h) =>
      h.finding.location.path === ".github/workflows/twice.yml" &&
      h.finding.workflow.ruleId === "template-injection",
  );
  assert.equal(twice.length, 1);
  assert.deepEqual(twice[0]?.spans, [{ line: 10, endLine: 10 }]);
});

test("when the walk can't account for every warning, the count is kept unnamed", async () => {
  const base = ctx("linux", "mixed");
  const lane = done(
    await readZizmorRun(ranCapture("linux", "mixed"), {
      ...base,
      listInputs: async () => ({
        paths: [".github/workflows/broken.yml", ".github/workflows/other.yml"],
        complete: true,
      }),
    }),
  );
  assert.deepEqual(lane.notParsed, { paths: [".github/workflows/not-a-workflow.yml"], unnamed: 1 });
  const cut = done(
    await readZizmorRun(ranCapture("linux", "mixed"), {
      ...base,
      listInputs: async () => ({ paths: [".github/workflows/broken.yml"], complete: false }),
    }),
  );
  assert.equal(cut.notParsed.unnamed, 1);
  const thrown = done(
    await readZizmorRun(ranCapture("linux", "mixed"), {
      ...base,
      listInputs: () => Promise.reject(new Error("unreadable")),
    }),
  );
  assert.equal(thrown.notParsed.unnamed, 1);
});

test("exit codes map as DESIGN.md §5.7 says", async () => {
  const empty: { stdout: Uint8Array; stderr: Uint8Array } = {
    stdout: new Uint8Array(),
    stderr: new Uint8Array(),
  };
  const read = (code: number | null, out = empty) =>
    readZizmorRun(ranWith(code, out), ctx("linux", "bad"));
  const fail = async (code: number | null, failure: string, action: string | null) => {
    const lane = await read(code);
    assert.equal(lane.state, "failed");
    if (lane.state === "failed") assert.deepEqual([lane.failure, lane.action], [failure, action]);
  };
  await fail(1, "exit_code", "retry");
  await fail(2, "patchit_bug", null);
  await fail(127, "exit_code", "retry");
  await fail(null, "killed", "retry");
  const zero = done(await read(0, { stdout: Buffer.from("[]"), stderr: new Uint8Array() }));
  assert.deepEqual([zero.hits, zero.highest], [[], null]);
  for (const [code, highest] of [
    [11, "informational"],
    [12, "low"],
    [13, "medium"],
  ] as const) {
    assert.equal(done(await read(code, captured("linux", "bad"))).highest, highest);
  }
});

test("output that isn't zizmor's JSON fails the lane, never 0 findings", async () => {
  const lane = (stdout: string, code = 14) =>
    readZizmorRun(
      ranWith(code, { stdout: Buffer.from(stdout), stderr: new Uint8Array() }),
      ctx("linux", "bad"),
    );
  for (const bad of ["", "not json", "{}", '[{"ident":"x"}]', "[]"]) {
    const result = await lane(bad);
    assert.equal(result.state, "failed", bad);
    if (result.state === "failed") assert.equal(result.failure, "bad_output");
  }
  const planted = `[{"ident":"${PLANTED[0]}","desc":1}]`;
  const result = await lane(planted);
  assert.ok(!JSON.stringify(result).includes(PLANTED[0]));
  assert.equal((await lane("[]", 0)).state, "done");
});

test("a timeout or output cap fails the lane", async () => {
  const out = captured("linux", "bad");
  for (const flags of [{ timedOut: true }, { capExceeded: true }]) {
    const lane = await readZizmorRun(ranWith(14, out, flags), ctx("linux", "bad"));
    assert.equal(lane.state, "failed");
  }
});
