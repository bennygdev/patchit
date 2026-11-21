import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { RunDirs } from "../run/run-dir.ts";
import { betterleaksArgs } from "./args.ts";

const root = process.platform === "win32" ? "C:\\run" : "/run";
const dirs: RunDirs = {
  root,
  cwd: join(root, "cwd"),
  home: join(root, "home"),
  tmp: join(root, "tmp"),
  out: join(root, "out"),
  report: join(root, "out", "report.json"),
};
const config = join(root, "betterleaks-config.toml");
const target = process.platform === "win32" ? "C:\\src\\app" : "/src/app";

const common = [
  `--config=${config}`,
  `--gitleaks-ignore-path=${dirs.cwd}`,
  "--redact=100",
  "--ignore-gitleaks-allow",
  "--report-format=json",
  `--report-path=${dirs.report}`,
  "--exit-code=3",
  "--max-target-megabytes=50",
  "--no-banner",
  "--no-color",
  "--log-level=warn",
];

describe("betterleaksArgs", () => {
  test("dir mode: our config, the empty ignore path, then the target after --", () => {
    assert.deepEqual(betterleaksArgs({ kind: "dir", target }, config, dirs), [
      "dir",
      ...common,
      "--",
      target,
    ]);
  });

  test("git mode runs on the mirror; stdin mode has no target", () => {
    const mirror = join(root, "mirror.git");
    assert.deepEqual(betterleaksArgs({ kind: "git", mirror }, config, dirs), [
      "git",
      ...common,
      "--",
      mirror,
    ]);
    assert.deepEqual(betterleaksArgs({ kind: "stdin" }, config, dirs), ["stdin", ...common]);
  });

  test("never passes a flag that sends secrets out, follows links or reads the target's config", () => {
    const all = [
      ...betterleaksArgs({ kind: "dir", target }, config, dirs),
      ...betterleaksArgs({ kind: "git", mirror: target }, config, dirs),
    ].join(" ");
    for (const flag of [
      "--validation",
      "--unsafe-auto-load-config",
      "--trust-local-git-config",
      "--follow-symlinks",
      "--baseline-path",
      "--diagnostics",
      "--match-context",
      "--verbose",
    ]) {
      assert.equal(all.includes(flag), false, flag);
    }
  });

  test("refuses relative paths", () => {
    assert.throws(() => betterleaksArgs({ kind: "dir", target: "src" }, config, dirs), /absolute/);
    assert.throws(() => betterleaksArgs({ kind: "git", mirror: "m" }, config, dirs), /absolute/);
    assert.throws(() => betterleaksArgs({ kind: "stdin" }, "c.toml", dirs), /absolute/);
  });
});
