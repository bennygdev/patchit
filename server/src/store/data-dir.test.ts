import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveDataDir } from "./data-dir.ts";

const at = (input: Parameters<typeof resolveDataDir>[0]): string => {
  const result = resolveDataDir(input);
  assert.ok(result.ok, "expected a data folder");
  return result.path;
};

test("Windows uses the local, not roaming, app data folder", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\sam\\AppData\\Local", APPDATA: "C:\\Roaming" };
  assert.equal(
    at({ mode: "npx", platform: "win32", env, homedir: "C:\\Users\\sam" }),
    "C:\\Users\\sam\\AppData\\Local\\patchit",
  );
  assert.equal(
    at({ mode: "npx", platform: "win32", env: {}, homedir: "C:\\Users\\sam" }),
    "C:\\Users\\sam\\AppData\\Local\\patchit",
  );
});

test("macOS and Linux use their own folders, with XDG_DATA_HOME only when absolute", () => {
  assert.equal(
    at({ mode: "npx", platform: "darwin", env: {}, homedir: "/Users/sam" }),
    "/Users/sam/Library/Application Support/patchit",
  );
  const linux = { mode: "npx", platform: "linux", homedir: "/home/sam" } as const;
  assert.equal(at({ ...linux, env: {} }), "/home/sam/.local/share/patchit");
  assert.equal(at({ ...linux, env: { XDG_DATA_HOME: "/srv/xdg" } }), "/srv/xdg/patchit");
  assert.equal(
    at({ ...linux, env: { XDG_DATA_HOME: "rel/xdg" } }),
    "/home/sam/.local/share/patchit",
  );
});

test("Docker uses /data, and PATCHIT_DATA_DIR overrides every mode", () => {
  assert.equal(at({ mode: "docker", platform: "linux", env: {}, homedir: "/root" }), "/data");
  const env = { PATCHIT_DATA_DIR: "/mnt/state/../patchit-state" };
  assert.equal(
    at({ mode: "docker", platform: "linux", env, homedir: "/root" }),
    "/mnt/patchit-state",
  );
});

test("a relative override or no home folder is an error, not a guess", () => {
  const relative = resolveDataDir({
    mode: "npx",
    platform: "linux",
    env: { PATCHIT_DATA_DIR: "data" },
    homedir: "/home/sam",
  });
  assert.equal(relative.ok, false);
  const homeless = resolveDataDir({ mode: "npx", platform: "linux", env: {}, homedir: "" });
  assert.equal(homeless.ok, false);
});
