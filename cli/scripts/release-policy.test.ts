import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (file: string) => readFile(new URL(`../../.github/${file}`, import.meta.url), "utf8");
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length;

// DESIGN.md §18.2 and §18.3: rules zizmor and actionlint don't enforce, kept by this test
test("the release uses no stored secret, no token for npm and no cache of any kind", async () => {
  const release = await read("workflows/release.yml");
  assert.doesNotMatch(release, /secrets\./);
  assert.doesNotMatch(release, /NODE_AUTH_TOKEN|NPM_TOKEN|_authToken/);
  assert.doesNotMatch(release, /^\s*cache(-dependency-path)?:/m);
  assert.doesNotMatch(release, /actions\/cache@/);
  const setups = count(release, /uses: actions\/setup-node@/g);
  assert.ok(setups > 0);
  assert.equal(count(release, /package-manager-cache: false/g), setups);
});

test("every Dependabot entry waits 7 days before it suggests a release", async () => {
  const dependabot = await read("dependabot.yml");
  const entries = count(dependabot, /^ {2}- package-ecosystem: /gm);
  assert.equal(entries, 3);
  assert.equal(count(dependabot, /^ {4}cooldown:\n {6}default-days: 7$/gm), entries);
});
