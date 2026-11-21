import assert from "node:assert/strict";
import { test } from "node:test";
import { LEFT_OUT } from "../values.ts";
import { lockTool, resolveCheck, upgradeStep } from "./lockfiles.ts";

const step = (path: string, ecosystem = "npm", name = "lodash", to: string | null = "4.17.21") =>
  upgradeStep({ ecosystem, name, from: "4.17.20", to, path });

test("each lockfile maps to its package manager", () => {
  const tools = [
    "package-lock.json",
    "npm-shrinkwrap.json",
    "a/pnpm-lock.yaml",
    "yarn.lock",
    "Cargo.lock",
    "go.mod",
    "uv.lock",
    "requirements.txt",
    "Pipfile.lock",
    "pnpm-lock.yaml.bak",
  ].map(lockTool);
  assert.deepEqual(tools, [
    "npm",
    "npm",
    "pnpm",
    "yarn",
    "cargo",
    "go",
    "uv",
    "pip",
    "other",
    "other",
  ]);
});

test("npm and pnpm commands never run install scripts", () => {
  for (const path of ["package-lock.json", "pnpm-lock.yaml"]) {
    const text = step(path);
    const commands = text.match(/`(npm|pnpm) [^`]*`/g) ?? [];
    assert.equal(commands.length, 2, path);
    for (const c of commands) assert.ok(c.endsWith("--ignore-scripts`"), c);
  }
  assert.ok(step("package-lock.json").includes("`npm install lodash@4.17.21 --ignore-scripts`"));
  assert.ok(step("pnpm-lock.yaml").includes('`"lodash": "4.17.21"`'));
});

test("yarn: a resolutions entry, and the user runs the install", () => {
  const text = step("yarn.lock");
  assert.ok(text.includes("`resolutions`"));
  assert.ok(text.includes("Don't run it yourself."));
  assert.ok(!/`yarn [a-z]/.test(text));
});

test("Cargo, Go, uv and requirements.txt have their own forms; uv asks first", () => {
  assert.ok(
    step("Cargo.lock", "crates.io", "smallvec", "1.6.1").includes(
      "`cargo update -p smallvec --precise 1.6.1`",
    ),
  );
  const go = step("go.mod", "Go", "golang.org/x/net", "0.23.0");
  assert.ok(go.includes("`go get golang.org/x/net@v0.23.0`") && go.includes("`go mod tidy`"));
  const uv = step("uv.lock", "PyPI", "requests", "2.32.0");
  assert.ok(
    uv.includes("ask the user before you run this") &&
      uv.includes("`uv lock --upgrade-package requests==2.32.0`"),
  );
  assert.equal(
    step("requirements.txt", "PyPI", "requests", "2.32.0"),
    "In `requirements.txt`, change the pin to `requests==2.32.0`.",
  );
  assert.ok(
    step("Gemfile.lock", "RubyGems", "rack", "3.0.1").includes("Don't run install scripts."),
  );
});

test("a picked version is a placeholder, not a value from an advisory", () => {
  assert.ok(step("requirements.txt", "PyPI", "requests", null).includes("`requests==<version>`"));
});

test("a value that fails its pattern leaves the command out, and nested lockfiles name their folder", () => {
  assert.equal(
    step("requirements.txt", "PyPI", "requests;id", "1.0.0"),
    `In \`requirements.txt\`, change the pin. ${LEFT_OUT}`,
  );
  assert.equal(
    resolveCheck("npm", "lodash", "apps/web/package-lock.json"),
    "In `apps/web`: `npm ls lodash`",
  );
  assert.equal(resolveCheck("npm", "lodash", "package-lock.json"), "`npm ls lodash`");
  assert.equal(resolveCheck("npm", "lo dash", "package-lock.json"), LEFT_OUT);
  assert.equal(resolveCheck("PyPI", "requests", "requirements.txt"), null);
  assert.equal(resolveCheck("crates.io", "smallvec", "Cargo.lock"), "`cargo tree -i smallvec`");
  assert.equal(
    resolveCheck("Go", "golang.org/x/net", "svc/go.mod"),
    "In `svc`: `go list -m golang.org/x/net`",
  );
});
