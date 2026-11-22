import assert from "node:assert/strict";
import { test } from "node:test";
import { pkg, secret, stored } from "../../test/fixtures/findings/builders.ts";
import { inputOf, scanOf } from "../../test/fixtures/prompts/scenarios.ts";
import { blockBody, cp } from "../../test/fixtures/prompts/sealed.ts";
import type { Target } from "../api/findings.ts";
import { unitKeyOf } from "../findings/units.ts";
import { nearestSafeFolder } from "./checks.ts";
import type { PromptScan } from "./inputs.ts";
import { buildUnitPrompt } from "./prompt.ts";
import { CONFIG_LINE } from "./rules.ts";
import { LEFT_OUT, leftOutCheck } from "./values.ts";

const CYRILLIC_E = cp(0x0435);
const BETTERLEAKS = "`betterleaks dir --redact=100 --no-banner --ignore-gitleaks-allow";

function secretChecks(path: string, scan: Partial<PromptScan> = {}): string {
  const f = stored(secret({ path, line: 2, tracked: "tracked" }));
  return blockBody(
    buildUnitPrompt(inputOf({ findings: [f], scan: scanOf(scan) })).markdown,
    "checks",
  );
}

test("the nearest safe folder is a parent, never the root, and never a hostile segment", () => {
  const cases: [string, string | null][] = [
    [`src/s${CYRILLIC_E}ttings.js`, "src"],
    ["a/b/$(touch x)/c.js", "a/b"],
    ["src/x;rm -rf ~/y/z.js", "src"],
    ["a/b c/d.js", "a"],
    ["a/-rf/b c.js", "a/-rf"],
    [`s${CYRILLIC_E}ttings.js`, null],
    ["$(touch x)/c.js", null],
    ["-rf/x y.js", null],
    ["~/x y.js", null],
    ["@x/y z.js", null],
    ["../etc/pass wd", null],
  ];
  for (const [path, folder] of cases) assert.equal(nearestSafeFolder(path), folder, path);
});

test("a secret file patchit won't name is checked through its folder, results limited to it", () => {
  const checks = secretChecks(`src/s${CYRILLIC_E}ttings.js`);
  assert.ok(checks.includes(`1. ${BETTERLEAKS} src\`: patchit won't put this file's path`));
  assert.ok(checks.includes("Only results in the file named in <findings> count."));
  assert.ok(!checks.includes(CYRILLIC_E));
  for (const path of ["a/b/$(touch x)/c.js", "src/x;rm -rf ~/y/z.js"]) {
    const text = secretChecks(path);
    assert.ok(!/touch|rm -rf/.test(text), path);
  }
});

test("with no safe folder but the root, the Betterleaks check is left out, not widened", () => {
  for (const path of [`s${CYRILLIC_E}ttings.js`, "$(touch x)/c.js"]) {
    const checks = secretChecks(path, {
      repoConfigs: [{ path: ".gitleaksignore", scanner: "betterleaks" }],
    });
    assert.ok(checks.includes(`1. ${leftOutCheck("the Betterleaks check")}`), path);
    assert.ok(!checks.includes("betterleaks dir"), path);
    // No scanner runs, so the repository's own Betterleaks files can't sway a check
    assert.ok(!checks.includes(CONFIG_LINE), path);
  }
  const folder = secretChecks(`src/s${CYRILLIC_E}ttings.js`, {
    repoConfigs: [{ path: "src/.gitleaksignore", scanner: "betterleaks" }],
  });
  assert.ok(folder.includes(CONFIG_LINE));
});

test("a left-out check is skipped and reported, never asked about or improvised", () => {
  const text = leftOutCheck("the zizmor check");
  assert.ok(text.includes("Don't run it or anything in its place"));
  assert.ok(text.includes("don't stop to ask"));
  assert.ok(text.includes("say in your report that it wasn't run and why, then go on."));
  assert.ok(!text.includes("Ask the user"));
  assert.notEqual(text, LEFT_OUT);
});

test("an untracked .env in an odd folder: the git check is left out, Betterleaks never runs", () => {
  const path = `s${CYRILLIC_E}rvice/.env`;
  const f = stored(secret({ path, line: 2, tracked: "untracked" }));
  const { markdown } = buildUnitPrompt(inputOf({ findings: [f], scan: scanOf() }));
  const checks = blockBody(markdown, "checks");
  assert.ok(checks.includes(leftOutCheck("the `git check-ignore` check")));
  assert.ok(!checks.includes("betterleaks"));
});

test("two lockfiles patchit won't print: steps and checks name each one's findings", () => {
  const odd = (dir: string) => `s${CYRILLIC_E}rvices/${dir}/package-lock.json`;
  const paths = [odd("api"), "package-lock.json", odd("web"), odd("api")];
  const findings = paths.map((path, i) =>
    stored(
      pkg({
        name: "lodash",
        version: "4.17.20",
        path,
        recordIds: [`GHSA-aaaa-bbbb-000${i}`],
        fixedVersions: ["4.18.1"],
      }),
    ),
  );
  const target: Target = {
    kind: "upgrade",
    ecosystem: "npm",
    name: "lodash",
    from: "4.17.20",
    to: "4.18.1",
    major: false,
    malCheck: "passed",
    stillAffectedBy: [],
    fixedVersions: ["4.18.1"],
    note: null,
  };
  const key = unitKeyOf(findings[0] ?? stored(pkg()));
  const scan = scanOf({ targets: { [key]: [target] } });
  const { markdown } = buildUnitPrompt(inputOf({ findings, scan }));
  const order = blockBody(markdown, "findings")
    .split("\n")
    .filter((l) => l.includes("Found by"))
    .map((l) => (l.includes("api/") ? "api" : l.includes("web/") ? "web" : "root"));
  const n = (dir: string) => order.flatMap((d, i) => (d === dir ? [i + 1] : []));
  const ref = (nums: number[]) =>
    nums.length === 1
      ? `finding ${nums[0]}`
      : `findings ${nums.slice(0, -1).join(", ")} and ${nums.at(-1)}`;
  const steps = blockBody(markdown, "steps");
  const checks = blockBody(markdown, "checks");
  for (const dir of ["api", "web"]) {
    const lockfile = `the lockfile in ${ref(n(dir))}`;
    assert.ok(steps.includes(`For ${lockfile}, in that lockfile's folder:`), dir);
    assert.ok(checks.includes(leftOutCheck(`the OSV-Scanner check for ${lockfile}`)), dir);
    assert.ok(checks.includes(leftOutCheck(`the \`npm ls\` check for ${lockfile}`)), dir);
  }
  assert.ok(!`${steps}\n${checks}`.includes("this lockfile"));
  assert.ok(!`${steps}\n${checks}`.includes(CYRILLIC_E));
  assert.ok(checks.includes("--lockfile=package-lock.json`"));
});

test("the OSV config line shows only when an OSV-Scanner check runs", () => {
  const repoConfigs = [{ path: "osv-scanner.toml", scanner: "osv-scanner" as const }];
  const checksFor = (path: string) => {
    const f = stored(pkg({ name: "lodash", version: "4.17.20", path }));
    return blockBody(
      buildUnitPrompt(inputOf({ findings: [f], scan: scanOf({ repoConfigs }) })).markdown,
      "checks",
    );
  };
  assert.ok(checksFor("package-lock.json").includes(CONFIG_LINE));
  assert.ok(!checksFor(`s${CYRILLIC_E}rvices/package-lock.json`).includes(CONFIG_LINE));
});

test("the Found by line names the scanner's bare version, never the release tag's v", () => {
  const f = stored(pkg({ scannerVersion: "v2.7.1" }));
  const { markdown } = buildUnitPrompt(inputOf({ findings: [f], scan: scanOf() }));
  const found = blockBody(markdown, "findings")
    .split("\n")
    .find((l) => l.includes("Found by"));
  assert.equal(found?.trim(), "Found by osv-scanner 2.7.1 in package-lock.json.");
});
