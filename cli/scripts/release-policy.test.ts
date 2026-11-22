import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (file: string) => readFile(new URL(`../../.github/${file}`, import.meta.url), "utf8");
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length;
// Full-line comments reach no user, so the npm rules read the workflow without them
const code = (text: string) =>
  text
    .split("\n")
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
const workflow = async () => code(await read("workflows/release.yml"));

const jobsOf = (release: string) => {
  const jobs = new Map<string, string>();
  for (const block of (release.split(/^jobs:\n/m)[1] ?? "").split(/^(?= {2}[a-z][\w-]*:$)/m)) {
    const name = /^ {2}([a-z][\w-]*):$/m.exec(block)?.[1];
    if (name !== undefined) jobs.set(name, block);
  }
  return jobs;
};
const job = (release: string, name: string) => {
  const block = jobsOf(release).get(name);
  assert.ok(block, `release.yml has no ${name} job`);
  return block;
};
// The job's header first, then one entry per step
const partsOf = (block: string) => block.split(/^(?= {6}- )/m);
const atLeast = (version: string, floor: string) => {
  const [a, b] = [version, floor].map((v) => v.split(".").map(Number));
  const i = (a ?? []).findIndex((part, index) => part !== b?.[index]);
  return i === -1 || (a?.[i] ?? 0) > (b?.[i] ?? 0);
};

const stage =
  /^ {10}npm stage publish "\.\/\$tarball" --access public --provenance --ignore-scripts --json \|$/m;
const claim = /\blive\b|\bpublished\b/i;

// DESIGN.md §18.2 and §18.3: rules zizmor and actionlint don't enforce, kept by this test
test("the release uses no stored secret, no npm token or npm config and no cache", async () => {
  const release = await read("workflows/release.yml");
  assert.doesNotMatch(release, /secrets\./);
  assert.doesNotMatch(
    release,
    /node_auth_token|npm_token|_authtoken|npm_config_|npm_id_token|registry-url|\.npmrc|always-auth|provenance-file|--otp/i,
  );
  assert.doesNotMatch(release, /^\s*cache(-dependency-path)?:/m);
  assert.doesNotMatch(release, /actions\/cache@/);
  const setups = count(release, /uses: actions\/setup-node@/g);
  assert.ok(setups > 0);
  assert.equal(count(release, /package-manager-cache: false/g), setups);
});

test("npm only ever stages the release, from the checked tarball, with provenance", async () => {
  const release = await workflow();
  const npm = job(release, "npm");
  assert.match(npm, stage);
  assert.match(npm, /^ {10}tarball="patchit-cli-\$VERSION\.tgz"$/m);
  // npm publish, pnpm publish or a second stage would each add a `publish` word
  assert.equal(count(release, /\bpublish\b/g), 1);
  assert.doesNotMatch(release, /\bnpm stage (?!publish |download <stage ID> --json\\`)/);
  assert.doesNotMatch(release, /uses: [^\n]*publish/i);
  assert.equal(count(release, /registry\.npmjs\.org/g), 1);
});

test("the npm job refuses an npm too old for staged publishing before it stages", async () => {
  const step = partsOf(job(await workflow(), "npm")).find((part) => stage.test(part)) ?? "";
  const gate =
    /npm_version="\$\(npm --version\)"\n {10}if \[ "\$\(printf '%s\\n' ([\d.]+) "\$npm_version" \| sort -V \| head -n 1\)" != ([\d.]+) \]; then\n {12}echo "::error::[^\n]*"\n {12}exit 1\n {10}fi\n/.exec(
      step,
    );
  assert.ok(gate, "no npm version check in the stage step");
  const [, floor = "", again] = gate;
  assert.equal(again, floor);
  assert.ok(atLeast(floor, "11.15.0"), `npm ${floor} predates npm stage`);
  assert.ok(gate.index < step.search(stage));
});

test("the GitHub release waits for npm's own copy, which only an approved stage gives", async () => {
  const release = await workflow();
  const block = job(release, "release");
  assert.match(block, /^ {4}needs: \[build, image, npm\]$/m);
  assert.match(block, /^ {4}timeout-minutes: (?:[1-9]|1[0-5])$/m);
  const parts = partsOf(block);
  const at = (pattern: RegExp) => parts.findIndex((part) => pattern.test(part));
  const checkAt = at(/^ {8}id: check$/m);
  const check = parts[checkAt] ?? "";
  assert.match(
    check,
    /\n {10}expected="sha512-\$\(openssl dgst -sha512 -binary "patchit-cli-\$VERSION\.tgz" \| base64 --wrap=0\)"\n/,
  );
  assert.match(
    check,
    /\n {12}served="\$\(curl --fail [^\n]*\\\n {14}"https:\/\/registry\.npmjs\.org\/patchit-cli\/\$VERSION" \| jq -r \.dist\.integrity\)" && break\n/,
  );
  assert.match(
    check,
    /\n {10}if \[ "\$served" != "\$expected" \]; then\n(?: {12}[^\n]*\n)*? {12}exit 1\n {10}fi\n {10}echo "integrity=\$expected" >> "\$GITHUB_OUTPUT"\n/,
  );
  assert.doesNotMatch(check, /^ {8}if:/m);
  assert.doesNotMatch(release, /continue-on-error/);
  // A short wait for npm's CDN, never for a person: at most 12 tries, 10 s apart
  const tries = /\n {10}for _ in ((?:\d+ )*\d+); do\n/.exec(check)?.[1]?.split(" ").length ?? 99;
  assert.ok(tries <= 12);
  assert.equal(count(release, /\bsleep\b/g), 1);
  assert.match(check, /^ {12}sleep 10$/m);
  assert.equal(
    count(release, /^\s*(?:while|until)\b/gm),
    count(release, /^\s*while IFS=\$'\\t' read -r [^\n]*; do$/gm),
  );
  const notesAt = at(/^ {6}- name: Write the release notes$/m);
  assert.ok(checkAt > 0 && notesAt > checkAt && at(/\bgh release create /) > notesAt);
  assert.match(parts[notesAt] ?? "", /INTEGRITY: \$\{\{ steps\.check\.outputs\.integrity \}\}/);
});

test("nothing says the npm version is out before the release job has seen npm serve it", async () => {
  const release = await workflow();
  for (const [name, block] of jobsOf(release)) {
    if (name !== "release") assert.doesNotMatch(block, claim, `the ${name} job`);
  }
  const parts = partsOf(job(release, "release"));
  const checkAt = parts.findIndex((part) => /^ {8}id: check$/m.test(part));
  assert.ok(checkAt > 0);
  assert.doesNotMatch(parts.slice(0, checkAt + 1).join(""), claim);
});

test("every publishing job waits for the maintainer in the release environment", async () => {
  const release = await workflow();
  for (const name of ["image", "npm", "release"]) {
    assert.match(job(release, name), /^ {4}environment: release$/m, `the ${name} job`);
  }
});

test("every Dependabot entry waits 7 days before it suggests a release", async () => {
  const dependabot = await read("dependabot.yml");
  const entries = count(dependabot, /^ {2}- package-ecosystem: /gm);
  assert.equal(entries, 3);
  assert.equal(count(dependabot, /^ {4}cooldown:\n {6}default-days: 7$/gm), entries);
});
