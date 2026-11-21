import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { buildFakeRepo, fakeTokens } from "../../../test/fixtures/betterleaks/fake-repo.ts";
import {
  type FakeInstall,
  fakeInstall,
  fakeRun,
} from "../../../test/fixtures/betterleaks/fake-run.ts";
import {
  bytesOf,
  FIRST_COMMIT,
  loadReport,
  SECOND_COMMIT,
} from "../../../test/fixtures/betterleaks/reports.ts";
import { MIRROR_PREFIX } from "../git/clone.ts";
import { findGit } from "../run/git.ts";
import { NO_GIT_REASON, runBetterleaksHistory } from "./history.ts";

const base = realpathSync(mkdtempSync(join(tmpdir(), "patchit-test-bl-history-")));
const tmpRoot = join(base, "tmp");
let install: FakeInstall;

before(async () => {
  mkdirSync(tmpRoot);
  install = await fakeInstall();
});
after(async () => {
  await install.cleanup();
  rmSync(base, { recursive: true, force: true });
});

describe("runBetterleaksHistory", async () => {
  const git = await findGit();
  const skip = git === null ? "git isn't installed" : false;

  test("without git, history isn't checked", async () => {
    const lane = await runBetterleaksHistory({
      pins: install.pins,
      platform: install.platform,
      scannersDir: install.scannersDir,
      source: { kind: "local", folder: base },
      git: null,
    });
    assert.deepEqual(lane, { state: "not_checked", reason: NO_GIT_REASON });
  });

  test("scans a bare mirror, finds the deleted file, then removes the mirror", {
    skip,
  }, async () => {
    if (git === null) return;
    const repo = join(base, "repo");
    mkdirSync(repo);
    await buildFakeRepo(git, repo, fakeTokens(), base);
    let mirrorSeen = "";
    const fake = fakeRun({ exitCode: 3, report: bytesOf(loadReport("git-report.json")) });
    const lane = await runBetterleaksHistory({
      pins: install.pins,
      platform: install.platform,
      scannersDir: install.scannersDir,
      runner: { tmpRoot },
      source: { kind: "local", folder: repo },
      git,
      run: async (request) => {
        const ran = await fake.run(request);
        mirrorSeen = fake.recorded.args.at(-1) ?? "";
        assert.equal(existsSync(join(mirrorSeen, "HEAD")), true);
        assert.equal(existsSync(join(mirrorSeen, ".git")), false);
        return ran;
      },
    });
    assert.equal(fake.recorded.args[0], "git");
    assert.equal(lane.state, "done");
    if (lane.state !== "done") return;
    const old = lane.findings.find((f) => f.location.path === "old.js");
    assert.equal(old?.kind === "secret" ? old.secret.tracked : null, "history");
    assert.deepEqual(old?.lanes, ["betterleaks-history"]);
    assert.deepEqual(Object.keys(lane.commitDates).sort(), [FIRST_COMMIT, SECOND_COMMIT]);
    assert.equal(existsSync(mirrorSeen), false);
    assert.deepEqual(
      readdirSync(tmpRoot).filter((n) => n.startsWith(MIRROR_PREFIX)),
      [],
    );
  });

  test("a clone that fails is a failed lane that offers a retry", { skip }, async () => {
    if (git === null) return;
    const plain = join(base, "plain");
    mkdirSync(plain);
    const fake = fakeRun({ exitCode: 0, report: bytesOf([]) });
    const lane = await runBetterleaksHistory({
      pins: install.pins,
      platform: install.platform,
      scannersDir: install.scannersDir,
      runner: { tmpRoot },
      source: { kind: "local", folder: plain },
      git,
      run: fake.run,
    });
    assert.equal(lane.state === "failed" ? lane.failure : null, "clone_failed");
    assert.equal(lane.state === "failed" ? lane.action : null, "retry");
    assert.equal(fake.recorded.requests, 0);
  });
});
