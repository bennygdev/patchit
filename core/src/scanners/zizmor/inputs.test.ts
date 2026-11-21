import assert from "node:assert/strict";
import type { Dirent } from "node:fs";
import { test } from "node:test";
import { repoDir } from "../../../test/fixtures/zizmor/captures.ts";
import { isZizmorInput, listZizmorInputs, WALK_DEPTH_CAP, WALK_ENTRY_CAP } from "./inputs.ts";

test("zizmor's collection rules, for a plain folder and a Git root", () => {
  const cases = [
    [".github/workflows/ci.yml", true, true],
    [".github/workflows/ci.yaml", true, true],
    [".github/workflows/ci.json", false, false],
    [".github/workflows/sub/ci.yml", false, false],
    ["sub/.github/workflows/ci.yml", true, false],
    ["action.yml", true, true],
    ["deep/er/action.yaml", true, true],
    [".github/dependabot.yml", true, true],
    ["sub/dependabot.yml", true, false],
    [".pre-commit-config.yaml", true, true],
    ["sub/.pre-commit-hooks.yaml", true, false],
    ["README.md", false, false],
    ["workflows/ci.yml", false, false],
  ] as const;
  for (const [path, generic, root] of cases) {
    assert.equal(isZizmorInput(path, "generic"), generic, `${path} generic`);
    assert.equal(isZizmorInput(path, "repo_root"), root, `${path} root`);
  }
});

test("the walk lists the fixture repo's inputs by each mode's rules", async () => {
  const generic = await listZizmorInputs(repoDir("mixed"), "generic");
  assert.deepEqual(generic, {
    complete: true,
    paths: [
      ".github/dependabot.yml",
      ".github/workflows/broken.yml",
      ".github/workflows/good.yml",
      ".github/workflows/not-a-workflow.yml",
      ".github/workflows/twice.yml",
      ".pre-commit-config.yaml",
      "actions/setup/action.yml",
      "sub/.github/workflows/nested.yml",
    ],
  });
  const root = await listZizmorInputs(repoDir("mixed"), "repo_root");
  assert.ok(!root.paths.includes("sub/.github/workflows/nested.yml"));
});

const entry = (name: string, kind: "dir" | "file" | "link"): Dirent =>
  ({ name, isDirectory: () => kind === "dir", isFile: () => kind === "file" }) as Dirent;

test("links aren't followed, and caps or unreadable folders mark the list incomplete", async () => {
  const linked = await listZizmorInputs("/r", "generic", async (dir) =>
    dir === "/r" ? [entry("action.yml", "link"), entry("x", "link")] : [],
  );
  assert.deepEqual(linked, { paths: [], complete: true });

  const wide = await listZizmorInputs("/r", "generic", async () =>
    Array.from({ length: WALK_ENTRY_CAP + 1 }, (_, i) => entry(`f${i}`, "file")),
  );
  assert.equal(wide.complete, false);

  const deep = await listZizmorInputs("/r", "generic", async () => [entry("d", "dir")]);
  assert.equal(deep.complete, false);
  assert.ok(WALK_DEPTH_CAP > 0);

  const broken = await listZizmorInputs("/r", "generic", async () => {
    throw new Error("EACCES");
  });
  assert.equal(broken.complete, false);
});
