import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { CONFIG_FILE, configPathIn, OSV_CONFIG, osvArgs } from "./args.ts";

const root = process.platform === "win32" ? "C:\\scan root" : "/scan root";
const config = join(root, "..", "run", CONFIG_FILE);
const FIXED = [
  "scan",
  "source",
  `--config=${config}`,
  "--recursive",
  "--no-ignore",
  "--no-call-analysis=all",
  "--no-resolve",
  "--x-disable-plugins=filesystem/vendored",
  "--format=json",
];

test("online passes the fixed flags, then -- and the scan root", () => {
  const args = osvArgs({ scanRoot: root, mode: { kind: "online" }, excludeDirs: [] }, config);
  assert.deepEqual(args, [...FIXED, "--", root]);
});

test("offline adds --offline, and the download flag only when asked", () => {
  const offline = { scanRoot: root, excludeDirs: [] };
  assert.deepEqual(osvArgs({ ...offline, mode: { kind: "offline", download: false } }, config), [
    ...FIXED,
    "--offline",
    "--",
    root,
  ]);
  assert.deepEqual(osvArgs({ ...offline, mode: { kind: "offline", download: true } }, config), [
    ...FIXED,
    "--offline",
    "--download-offline-databases",
    "--",
    root,
  ]);
});

test("skip-list folders become globs; anything but a plain name is a bug", () => {
  const args = osvArgs(
    { scanRoot: root, mode: { kind: "online" }, excludeDirs: ["node_modules", ".venv"] },
    config,
  );
  assert.deepEqual(args.slice(FIXED.length), [
    "--x-exclude=g:**/node_modules",
    "--x-exclude=g:**/.venv",
    "--",
    root,
  ]);
  for (const name of ["a/b", "..", "", "r:.*", "-x", "g:**", "a\\b"]) {
    assert.throws(
      () => osvArgs({ scanRoot: root, mode: { kind: "online" }, excludeDirs: [name] }, config),
      /plain name/,
      name,
    );
  }
});

test("the scan root and config must be absolute", () => {
  const input = { mode: { kind: "online" } as const, excludeDirs: [] };
  assert.throws(() => osvArgs({ ...input, scanRoot: "relative" }, config), /absolute/);
  assert.throws(() => osvArgs({ ...input, scanRoot: root }, CONFIG_FILE), /absolute/);
});

test("our config is comments only, and lives in the run dir, outside cwd", () => {
  for (const line of OSV_CONFIG.split("\n")) assert.ok(line === "" || line.startsWith("#"));
  const dirs = {
    root: join(root, "run"),
    cwd: join(root, "run", "cwd"),
    home: "",
    tmp: "",
    out: "",
    report: "",
  };
  assert.equal(configPathIn(dirs), join(root, "run", CONFIG_FILE));
});
