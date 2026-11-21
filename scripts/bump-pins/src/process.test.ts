import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ghEnv, printable, sigstoreEnv, spawnRun } from "./process.ts";

const SOURCE = {
  SystemRoot: "C:\\Windows",
  PATH: "/usr/bin",
  HTTPS_PROXY: "http://proxy:3128",
  GH_TOKEN: "gho_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  APPDATA: "C:\\Users\\me\\AppData\\Roaming",
  AWS_SECRET_ACCESS_KEY: "nope",
  TUF_ROOT: "/home/me/.sigstore",
  NODE_OPTIONS: "--require evil.js",
};

test("cosign and slsa-verifier get a throwaway home and no tokens", () => {
  const env = sigstoreEnv(SOURCE, "/tmp/work/home");
  assert.deepEqual(Object.keys(env).sort(), [
    "HOME",
    "HTTPS_PROXY",
    "SystemRoot",
    "TEMP",
    "TMP",
    "TMPDIR",
    "TUF_ROOT",
    "USERPROFILE",
    "XDG_CACHE_HOME",
  ]);
  assert.equal(env.TUF_ROOT, join("/tmp/work/home", "tuf"));
  assert.equal(env.HOME, "/tmp/work/home");
});

test("gh keeps its own sign-in and nothing else", () => {
  const env = ghEnv(SOURCE, "/tmp/work/gh-cache");
  assert.equal(env.GH_TOKEN, SOURCE.GH_TOKEN);
  assert.equal(env.APPDATA, SOURCE.APPDATA);
  assert.equal(env.XDG_CACHE_HOME, "/tmp/work/gh-cache");
  for (const name of ["AWS_SECRET_ACCESS_KEY", "PATH", "NODE_OPTIONS", "TUF_ROOT"]) {
    assert.equal(env[name], undefined, name);
  }
});

test("printed output loses tokens and terminal control characters", () => {
  const esc = String.fromCodePoint(0x1b);
  const rtl = String.fromCodePoint(0x202e);
  const text = `token ${SOURCE.GH_TOKEN} and secret-value-123 ${esc}[31mred${rtl}\nnext`;
  const cleaned = printable(text, ["secret-value-123"]);
  assert.ok(!cleaned.includes(SOURCE.GH_TOKEN));
  assert.ok(!cleaned.includes("secret-value-123"));
  assert.ok(!cleaned.includes(esc) && !cleaned.includes(rtl));
  assert.match(cleaned, /\[redacted\] and \[redacted\]/);
  assert.match(cleaned, /\nnext$/);
});

test("runs with no shell, only the given environment, and a timeout", async () => {
  const script =
    "console.log(JSON.stringify({ argv: process.argv.slice(1), keys: Object.keys(process.env) }))";
  process.env.BUMP_PINS_PARENT_SECRET = "parent only";
  let result: Awaited<ReturnType<typeof spawnRun>>;
  try {
    result = await spawnRun({
      command: process.execPath,
      args: ["-e", script, "a && echo hacked", "$HOME"],
      env: { ONLY_THIS: "1" },
      cwd: tmpdir(),
    });
  } finally {
    delete process.env.BUMP_PINS_PARENT_SECRET;
  }
  assert.ok(result.ok);
  assert.equal(result.code, 0);
  const seen = JSON.parse(result.stdout);
  assert.deepEqual(seen.argv, ["a && echo hacked", "$HOME"]);
  assert.ok(seen.keys.includes("ONLY_THIS"));
  // libuv adds a few system variables (PATH, SYSTEMROOT, TEMP) on Windows; nothing else leaks
  assert.ok(!seen.keys.includes("BUMP_PINS_PARENT_SECRET"));

  const slow = await spawnRun({
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 60000)"],
    env: {},
    cwd: tmpdir(),
    timeoutMs: 200,
  });
  assert.ok(slow.ok && slow.timedOut);

  const chatty = await spawnRun({
    command: process.execPath,
    args: ["-e", 'process.stdout.write("x".repeat(100000))'],
    env: {},
    cwd: tmpdir(),
    maxOutputBytes: 1000,
  });
  assert.equal(chatty.ok, false);

  const missing = await spawnRun({
    command: join(tmpdir(), "no-such-verifier"),
    args: [],
    env: {},
    cwd: tmpdir(),
  });
  assert.equal(missing.ok, false);
});
