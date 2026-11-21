import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  buildFakeRepo,
  FILES,
  fakeTokens,
  tokenValues,
} from "../../../test/fixtures/betterleaks/fake-repo.ts";
import {
  emptyRecord,
  type FakeInstall,
  fakeInstall,
  fakeRun,
} from "../../../test/fixtures/betterleaks/fake-run.ts";
import { bytesOf, loadReport } from "../../../test/fixtures/betterleaks/reports.ts";
import type { ReportedFinding } from "../../findings/schema.ts";
import type { SourceKind } from "../../source/scan-root.ts";
import { findGit } from "../run/git.ts";
import { runBetterleaksWorkingTree, UNKNOWN_TRACKING_NOTE } from "./lane.ts";
import type { BetterleaksLane, BetterleaksRequest } from "./outcome.ts";

const base = realpathSync(mkdtempSync(join(tmpdir(), "patchit-test-bl-lane-")));
const tokens = fakeTokens();
let install: FakeInstall;
const logged: string[] = [];
const saved = { log: console.log, warn: console.warn, error: console.error, info: console.info };

before(async () => {
  install = await fakeInstall();
  for (const name of ["log", "warn", "error", "info"] as const) {
    console[name] = (...args: unknown[]) => logged.push(args.map(String).join(" "));
  }
});
after(async () => {
  Object.assign(console, saved);
  await install.cleanup();
  rmSync(base, { recursive: true, force: true });
});

// The working tree the captured report was taken from, with this run's fake tokens
function tree(name: string): string {
  const root = join(base, name);
  mkdirSync(join(root, "config"), { recursive: true });
  writeFileSync(join(root, "app.js"), FILES.app(tokens));
  writeFileSync(join(root, "allowed.js"), FILES.allowed(tokens));
  writeFileSync(join(root, ".env"), FILES.env(tokens));
  writeFileSync(join(root, "config", "aws.ini"), FILES.aws(tokens));
  return root;
}

const request = (run: BetterleaksRequest["run"]): BetterleaksRequest => ({
  pins: install.pins,
  platform: install.platform,
  scannersDir: install.scannersDir,
  runner: { tmpRoot: base },
  run,
});

function assertNoSecret(value: unknown): void {
  const text = JSON.stringify(value) + logged.join("\n");
  for (const secret of tokenValues(tokens)) assert.equal(text.includes(secret), false);
}

const byPath = (lane: BetterleaksLane): Map<string, ReportedFinding> =>
  new Map(
    lane.state === "done" || lane.state === "failed"
      ? lane.findings.map((f) => [f.location.path, f])
      : [],
  );

const trackedOf = (f: ReportedFinding | undefined) =>
  f?.kind === "secret" ? f.secret.tracked : null;

async function scanTree(kind: SourceKind, root: string, report: unknown, exitCode = 3) {
  const fake = fakeRun({ exitCode, report: bytesOf(report) }, emptyRecord());
  const lane = await runBetterleaksWorkingTree({
    ...request(fake.run),
    root: { kind, path: root, betterleaksPath: root },
    git: null,
  });
  return { lane, recorded: fake.recorded };
}

describe("runBetterleaksWorkingTree with captured reports", () => {
  test("an upload: four findings, unknown tracking, the allow comment marked", async () => {
    const root = tree("upload");
    const { lane, recorded } = await scanTree("upload", root, loadReport("dir-report.json", root));
    assert.equal(lane.state, "done");
    const found = byPath(lane);
    assert.deepEqual([...found.keys()].sort(), [".env", "allowed.js", "app.js", "config/aws.ini"]);
    assert.ok([...found.values()].every((f) => trackedOf(f) === "unknown"));
    assert.deepEqual(found.get("allowed.js")?.suppressedInCode, {
      marker: "gitleaks:allow",
      path: "allowed.js",
      line: 1,
    });
    assert.equal(recorded.args.at(-1), root);
    assert.doesNotMatch(recorded.config, /allowlists/);
    assertNoSecret(lane);
    assert.deepEqual(logged, []);
  });

  test("a tarball is tracked throughout", async () => {
    const root = tree("tarball");
    const { lane } = await scanTree("github", root, loadReport("dir-report.json", root));
    assert.ok([...byPath(lane).values()].every((f) => trackedOf(f) === "tracked"));
  });

  test("a local folder gets the skip list, and git's view of what's tracked", async (t) => {
    const git = await findGit();
    if (git === null) {
      t.skip("git isn't installed");
      return;
    }
    const root = join(base, "local");
    mkdirSync(root);
    await buildFakeRepo(git, root, tokens, base);
    const fake = fakeRun({ exitCode: 3, report: bytesOf(loadReport("dir-report.json", root)) });
    const lane = await runBetterleaksWorkingTree({
      ...request(fake.run),
      root: { kind: "local", path: root, betterleaksPath: root },
      git,
    });
    const found = byPath(lane);
    assert.equal(trackedOf(found.get("app.js")), "tracked");
    assert.equal(trackedOf(found.get("config/aws.ini")), "tracked");
    assert.equal(trackedOf(found.get(".env")), "untracked");
    assert.equal(found.get(".env")?.severity.score, 1);
    assert.match(fake.recorded.config, /\[\[allowlists\]\]/);
    assertNoSecret(lane);
  });

  test("a local folder git can't read is unknown, with a note", async () => {
    const root = tree("local-no-git");
    const { lane } = await scanTree("local", root, loadReport("dir-report.json", root));
    assert.ok([...byPath(lane).values()].every((f) => trackedOf(f) === "unknown"));
    assert.deepEqual(lane.state === "done" ? lane.notes : null, [UNKNOWN_TRACKING_NOTE]);
  });

  test("results outside the scan folder are dropped with a note that names no path", async () => {
    const root = tree("outside");
    const report = loadReport("dir-report.json", root);
    const [first] = report;
    assert.ok(first !== undefined);
    first.File = join(base, "elsewhere", "secret.js");
    const { lane } = await scanTree("upload", root, report);
    assert.equal(byPath(lane).size, 3);
    const notes = lane.state === "done" ? lane.notes : [];
    assert.equal(notes.length, 1);
    assert.equal(notes.join(" ").includes("elsewhere"), false);
  });
});

describe("runBetterleaksWorkingTree's failures", () => {
  test("a report that fails the redaction check is discarded whole", async () => {
    const root = tree("unredacted");
    const report = loadReport("dir-report.json", root);
    const last = report.at(-1);
    assert.ok(last !== undefined);
    last.Secret = tokens.awsKeyId;
    last.Match = `aws_access_key_id = ${tokens.awsKeyId}`;
    const { lane } = await scanTree("upload", root, report);
    assert.equal(lane.state, "failed");
    if (lane.state !== "failed") return;
    assert.equal(lane.failure, "redaction_failed");
    assert.deepEqual(lane.findings, []);
    assert.match(lane.message, /redaction check failed/);
    assertNoSecret(lane);
    assert.deepEqual(logged, []);
  });

  test("exit 1 with a report keeps its findings and fails as partial", async () => {
    const root = tree("partial");
    const { lane } = await scanTree("upload", root, loadReport("dir-report.json", root), 1);
    assert.equal(lane.state, "failed");
    if (lane.state !== "failed") return;
    assert.equal(lane.partial, true);
    assert.equal(lane.findings.length, 4);
  });

  test("exit codes that disagree with the report fail", async () => {
    const root = tree("disagree");
    const empty = await scanTree("upload", root, [], 3);
    const full = await scanTree("upload", root, loadReport("dir-report.json", root), 0);
    for (const { lane } of [empty, full]) {
      assert.equal(lane.state === "failed" ? lane.failure : null, "bad_output");
    }
  });

  test("an unknown flag is a patchit bug; no report is a failure", async () => {
    const bug = await scanTree("upload", tree("bug"), [], 126);
    assert.equal(bug.lane.state === "failed" ? bug.lane.failure : null, "patchit_bug");
    const fake = fakeRun({ exitCode: 3, report: null });
    const root = tree("no-report");
    const lane = await runBetterleaksWorkingTree({
      ...request(fake.run),
      root: { kind: "upload", path: root, betterleaksPath: root },
      git: null,
    });
    assert.equal(lane.state === "failed" ? lane.failure : null, "no_report");
  });

  test("no build for the platform is not checked; a missing binary asks to reinstall", async () => {
    const root = tree("missing");
    const shape = {
      root: { kind: "upload" as const, path: root, betterleaksPath: root },
      git: null,
    };
    const none = await runBetterleaksWorkingTree({
      ...request(undefined),
      platform: null,
      ...shape,
    });
    assert.equal(none.state, "not_checked");
    const gone = await runBetterleaksWorkingTree({
      ...request(undefined),
      scannersDir: join(base, "empty-cache"),
      ...shape,
    });
    assert.equal(gone.state === "failed" ? gone.action : null, "reinstall");
  });
});
