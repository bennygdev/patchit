import assert from "node:assert/strict";
import { test } from "node:test";
import { LEFT_OUT, leftOutCheck } from "../values.ts";
import { lockTool, resolveCheck, upgradeStep } from "./lockfiles.ts";

const step = (
  path: string,
  ecosystem = "npm",
  name = "lodash",
  to: string | null = "4.17.21",
  findings: number[] = [1],
) => upgradeStep({ ecosystem, name, from: "4.17.20", to, path, findings });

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
  for (const [path, count] of [
    ["package-lock.json", 3],
    ["pnpm-lock.yaml", 2],
  ] as const) {
    const text = step(path);
    const commands = text.match(/`(npm|pnpm) [^`]*`/g) ?? [];
    assert.equal(commands.length, count, path);
    for (const c of commands) assert.ok(c.endsWith("--ignore-scripts`"), c);
  }
  assert.ok(step("package-lock.json").includes("`npm install lodash@4.17.21 --ignore-scripts`"));
  assert.ok(step("pnpm-lock.yaml").includes('`"lodash": "4.17.21"`'));
});

test("npm keeps an exact pin exact: --save-exact only where package.json pins one", () => {
  const lines = step("package-lock.json").split("\n");
  const exact = lines.findIndex((l) => l.includes("at an exact version"));
  const range = lines.findIndex((l) => l.includes("with a range"));
  assert.ok(lines[exact]?.includes("such as `4.17.20`"));
  assert.equal(
    lines[exact + 1]?.trim(),
    "`npm install lodash@4.17.21 --save-exact --ignore-scripts`",
  );
  assert.ok(lines[range]?.includes("such as `^4.17.20`"));
  assert.equal(lines[range + 1]?.trim(), "`npm install lodash@4.17.21 --ignore-scripts`");
  // pnpm update keeps the pin's own form (exact stays exact), so it has one branch only
  assert.ok(!step("pnpm-lock.yaml").includes("--save-exact"));
  const odd = upgradeStep({
    ecosystem: "npm",
    name: "lodash",
    from: "4.17.20;id",
    to: "4.17.21",
    path: "package-lock.json",
    findings: [1],
  });
  assert.ok(!odd.includes(";id") && odd.includes("such as `1.2.3`"));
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

test("a lockfile patchit won't print is named by its findings, so two never blur", () => {
  const cyrillic = `servic${String.fromCodePoint(0x0435)}s`;
  const a = step(`${cyrillic}/api/package-lock.json`, "npm", "lodash", "4.17.21", [1, 3]);
  const b = step(`${cyrillic}/web/package-lock.json`, "npm", "lodash", "4.17.21", [2]);
  assert.ok(a.startsWith("For the lockfile in findings 1 and 3, in that lockfile's folder:\n"), a);
  assert.ok(b.startsWith("For the lockfile in finding 2, in that lockfile's folder:\n"), b);
  for (const text of [a, b]) assert.ok(!text.includes(cyrillic) && !text.includes("this lockfile"));
  assert.equal(
    step("a;b/requirements.txt", "PyPI", "requests", "2.32.0", [4]),
    "In the lockfile in finding 4, change the pin to `requests==2.32.0`.",
  );
});

test("a value that fails its pattern leaves the command out, and nested lockfiles name their folder", () => {
  assert.equal(
    step("requirements.txt", "PyPI", "requests;id", "1.0.0"),
    `In \`requirements.txt\`, change the pin. ${LEFT_OUT}`,
  );
  assert.equal(
    resolveCheck("npm", "lodash", "apps/web/package-lock.json", [1]),
    "In `apps/web`: `npm ls lodash`",
  );
  assert.equal(resolveCheck("npm", "lodash", "package-lock.json", [1]), "`npm ls lodash`");
  assert.equal(
    resolveCheck("npm", "lo dash", "package-lock.json", [1]),
    leftOutCheck("the `npm ls` check for `package-lock.json`"),
  );
  assert.equal(
    resolveCheck("npm", "lodash", "a b/package-lock.json", [2, 5]),
    leftOutCheck("the `npm ls` check for the lockfile in findings 2 and 5"),
  );
  assert.equal(resolveCheck("PyPI", "requests", "requirements.txt", [1]), null);
  assert.equal(
    resolveCheck("crates.io", "smallvec", "Cargo.lock", [1]),
    "`cargo tree -i smallvec`",
  );
  assert.equal(
    resolveCheck("Go", "golang.org/x/net", "svc/go.mod", [1]),
    "In `svc`: `go list -m golang.org/x/net`",
  );
});
