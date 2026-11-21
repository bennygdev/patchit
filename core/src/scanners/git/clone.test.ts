import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import {
  type SpawnCall,
  spyingSpawn,
  startFakeGithub,
} from "../../../test/fixtures/betterleaks/dumb-http.ts";
import {
  buildFakeRepo,
  fakeGithubToken,
  fakeTokens,
} from "../../../test/fixtures/betterleaks/fake-repo.ts";
import { findGit, type GitBinary, runGit } from "../run/git.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { isGithubName, MIRROR_PREFIX, withMirror } from "./clone.ts";

const base = realpathSync(mkdtempSync(join(tmpdir(), "patchit-test-clone-")));
after(() => rmSync(base, { recursive: true, force: true }));

const mirrorsLeft = (root: string) => readdirSync(root).filter((n) => n.startsWith(MIRROR_PREFIX));

// Every file under a folder, as text, to search for anything the clone kept
function allText(dir: string): string {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, "latin1"))
    .join("\n");
}

async function git(bin: GitBinary, args: string[]): Promise<string> {
  const outcome = await runGit(
    { git: bin, args, limits: RUN_LIMITS["git-clone"] },
    { tmpRoot: base },
  );
  if (outcome.kind !== "ran" || outcome.result.exitCode !== 0)
    throw new Error(`git ${args[0]} failed`);
  return new TextDecoder().decode(outcome.result.stdout).trim();
}

describe("isGithubName", () => {
  test("allows GitHub's characters only, and never . or ..", () => {
    for (const ok of ["octo-org", "repo.js", "a_b", "A1"]) assert.equal(isGithubName(ok), true, ok);
    for (const bad of [".", "..", "", "a/b", "a b", "x".repeat(101), "a\nb", "a:b", "é"]) {
      assert.equal(isGithubName(bad), false, bad);
    }
  });
});

describe("withMirror", async () => {
  const bin = await findGit();
  const skip = bin === null ? "git isn't installed" : false;
  const repo = join(base, "repo");
  const tmpRoot = join(base, "tmp");

  before(async () => {
    if (bin === null) return;
    mkdirSync(repo);
    mkdirSync(tmpRoot);
    await buildFakeRepo(bin, repo, fakeTokens(), base);
  });

  test("local folders: a bare --mirror --no-local clone, removed afterwards", {
    skip,
  }, async () => {
    if (bin === null) return;
    const calls: SpawnCall[] = [];
    const result = await withMirror(
      { kind: "local", folder: repo },
      { git: bin, tmpRoot, runner: { tmpRoot, spawn: spyingSpawn(calls) } },
      async (mirror) => {
        assert.equal(await git(bin, ["-C", mirror, "rev-parse", "--is-bare-repository"]), "true");
        return git(bin, ["-C", mirror, "rev-list", "--all", "--count"]);
      },
    );
    assert.deepEqual(result, { ok: true, value: "2" });
    const args = calls[0]?.args ?? [];
    const clone = args.indexOf("clone");
    assert.deepEqual(args.slice(clone, clone + 5), [
      "clone",
      "--mirror",
      "--no-local",
      "--quiet",
      "--",
    ]);
    assert.equal(args[clone + 5], repo);
    assert.ok(args.includes(`safe.directory=${repo.replaceAll("\\", "/")}`));
    // upload-pack never sees -c options, so the folder is trusted through a global file
    const global = calls[0]?.env.GIT_CONFIG_GLOBAL ?? "";
    assert.ok(global.startsWith(join(tmpRoot, "patchit-run-")) && global.endsWith("gitconfig"));
    assert.equal(calls[0]?.env.GIT_CONFIG_NOSYSTEM, "1");
    assert.deepEqual(mirrorsLeft(tmpRoot), []);
  });

  test("the mirror is removed even when its use throws", { skip }, async () => {
    if (bin === null) return;
    await assert.rejects(
      withMirror(
        { kind: "local", folder: repo },
        { git: bin, tmpRoot, runner: { tmpRoot } },
        () => {
          throw new Error("boom");
        },
      ),
      /boom/,
    );
    assert.deepEqual(mirrorsLeft(tmpRoot), []);
  });

  test("a folder that isn't a repository fails without naming it", { skip }, async () => {
    if (bin === null) return;
    const plain = join(base, "plain");
    mkdirSync(plain);
    const result = await withMirror(
      { kind: "local", folder: plain },
      { git: bin, tmpRoot, runner: { tmpRoot } },
      async () => "used",
    );
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.failure, "clone_failed");
    assert.equal(result.message.includes(plain), false);
    assert.deepEqual(mirrorsLeft(tmpRoot), []);
  });

  test("refuses hostile names and an empty token before running git", { skip }, async () => {
    if (bin === null) return;
    const calls: SpawnCall[] = [];
    const deps = { git: bin, tmpRoot, runner: { tmpRoot, spawn: spyingSpawn(calls) } };
    for (const source of [
      { kind: "github", owner: "..", repo: "x", token: null },
      { kind: "github", owner: "o", repo: "--upload-pack=touch x", token: null },
      { kind: "github", owner: "o", repo: "r", token: "" },
      { kind: "local", folder: "relative/path" },
      // Folders that would break out of the [safe] file's value into config of their own
      { kind: "local", folder: `${base}/a"\n[core]\n\tfsmonitor = evil` },
      { kind: "local", folder: `${base}/x]\n[core` },
      { kind: "local", folder: `${base}/*` },
    ] as const) {
      const result = await withMirror(source, deps, async () => "used");
      assert.equal(result.ok ? null : result.failure, "invalid_source");
    }
    assert.equal(calls.length, 0);
    assert.deepEqual(mirrorsLeft(tmpRoot), []);
  });

  describe("GitHub, against a fake host on 127.0.0.1", () => {
    const token = fakeGithubToken();
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    const served = join(base, "served.git");

    before(async () => {
      if (bin === null) return;
      await git(bin, ["clone", "--bare", "--no-local", "--quiet", "--", repo, served]);
      await git(bin, ["-C", served, "update-server-info"]);
    });

    test("the token reaches the host only through the child's env", { skip }, async () => {
      if (bin === null) return;
      const host = await startFakeGithub(served, `basic ${basic}`);
      const calls: SpawnCall[] = [];
      try {
        const result = await withMirror(
          { kind: "github", owner: "octo-org", repo: "app", token },
          {
            git: bin,
            tmpRoot,
            runner: { tmpRoot, spawn: spyingSpawn(calls, host.base) },
            githubRemote: (owner, name) => `${host.base}/${owner}/${name}.git`,
          },
          async (mirror) => ({
            commits: await git(bin, ["-C", mirror, "rev-list", "--all", "--count"]),
            config: readFileSync(join(mirror, "config"), "utf8"),
            everything: allText(mirror),
          }),
        );
        assert.equal(result.ok, true);
        if (!result.ok) return;
        assert.equal(result.value.commits, "2");
        assert.ok(host.requests.length > 0 && host.requests.every((r) => r.authorized));
        // Never on the command line, which other local users can read
        const argv = calls.flatMap((c) => c.args).join(" ");
        assert.equal(argv.includes(token) || argv.includes(basic), false);
        assert.deepEqual(
          calls.map((c) => [c.env.GIT_CONFIG_COUNT, c.env.GIT_CONFIG_VALUE_0]),
          [["1", `AUTHORIZATION: basic ${basic}`]],
        );
        // Only a local clone trusts a folder through a global config file
        assert.deepEqual(
          calls.map((c) => c.env.GIT_CONFIG_GLOBAL),
          ["/dev/null"],
        );
        // Never kept in the clone
        for (const text of [result.value.config, result.value.everything]) {
          assert.equal(text.includes(token) || text.includes(basic), false);
          assert.equal(/extraheader|authorization/i.test(text), false);
        }
        assert.deepEqual(mirrorsLeft(tmpRoot), []);
      } finally {
        await host.close();
      }
    });

    test("without the token the host refuses, and the failure names no URL", { skip }, async () => {
      if (bin === null) return;
      const host = await startFakeGithub(served, `basic ${basic}`);
      try {
        const result = await withMirror(
          { kind: "github", owner: "octo-org", repo: "app", token: null },
          {
            git: bin,
            tmpRoot,
            runner: { tmpRoot },
            githubRemote: (owner, name) => `${host.base}/${owner}/${name}.git`,
          },
          async () => "used",
        );
        assert.equal(result.ok ? null : result.failure, "clone_failed");
        assert.equal(result.ok ? "" : result.message.includes("127.0.0.1"), false);
        assert.ok(host.requests.every((r) => !r.authorized));
        assert.deepEqual(mirrorsLeft(tmpRoot), []);
      } finally {
        await host.close();
      }
    });
  });
});
