import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { parsePins } from "@patchit/core/scanners/install/pins";
import { addRelease, asset, binaryBytes, sha256 } from "../test/fixtures/fake-github.ts";
import { COMMITTED_PINS, FAKE_TOKEN, harness, newerReleases } from "../test/fixtures/harness.ts";
import { EXIT_ERROR, EXIT_OK, EXIT_REFUSED } from "./checks.ts";

const committed = () => readFile(COMMITTED_PINS, "utf8");

test("bumps all three tools and writes a pins.json that core's schema accepts", async () => {
  const h = await harness();
  try {
    newerReleases(h.world);
    assert.equal(await h.bump(), EXIT_OK, h.output());
    const parsed = parsePins(JSON.parse(await h.pinsText()));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const { tools } = parsed.pins;
    assert.equal(tools["osv-scanner"].version, "v2.8.0");
    assert.equal(tools["osv-scanner"].immutable, false);
    assert.equal(tools.betterleaks.version, "v1.11.0");
    assert.deepEqual(tools.betterleaks.identity, {
      kind: "cosign",
      certificateIdentity:
        "https://github.com/betterleaks/betterleaks/.github/workflows/release.yml@refs/tags/v1.11.0",
      oidcIssuer: "https://token.actions.githubusercontent.com",
    });
    assert.equal(tools.zizmor.platforms["win-arm64"], undefined);
    // binarySha256 is the extracted entry's hash, not the archive's
    const zip = tools.betterleaks.platforms["win-x64"];
    assert.equal(zip?.binarySha256, sha256(binaryBytes("betterleaks", "v1.11.0", "win-x64")));
    assert.notEqual(zip?.binarySha256, zip?.sha256);
    const tar = tools.zizmor.platforms["linux-x64"];
    assert.equal(tar?.binarySha256, sha256(binaryBytes("zizmor", "v1.33.0", "linux-x64")));
    const bare = tools["osv-scanner"].platforms["mac-arm64"];
    assert.equal(bare?.binarySha256, sha256(binaryBytes("osv-scanner", "v2.8.0", "mac-arm64")));
    assert.match(h.output(), /known exception/);
    assert.deepEqual(await h.leftovers(), []);
  } finally {
    await h.dispose();
  }
});

test("--check passes on the pins it wrote and changes nothing", async () => {
  const h = await harness();
  try {
    newerReleases(h.world);
    assert.equal(await h.bump(), EXIT_OK);
    const written = await h.pinsText();
    assert.equal(await h.bump("check"), EXIT_OK, h.output());
    assert.equal(await h.pinsText(), written);
  } finally {
    await h.dispose();
  }
});

test("7-day rule: a 6-day-old release is refused, a 7-day-old one is taken", async () => {
  const h = await harness();
  try {
    addRelease(h.world, "betterleaks", "v1.11.0", { daysOld: 7 });
    addRelease(h.world, "betterleaks", "v1.12.0", { daysOld: 6 });
    assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_OK, h.output());
    const pins = parsePins(JSON.parse(await h.pinsText()));
    assert.ok(pins.ok);
    assert.equal(pins.pins.tools.betterleaks.version, "v1.11.0");
    assert.match(h.output(), /v1\.12\.0 is newer but under 7 days old/);
  } finally {
    await h.dispose();
  }
  const only = await harness();
  try {
    addRelease(only.world, "betterleaks", "v1.12.0", { daysOld: 6 });
    assert.equal(await only.bump("bump", ["betterleaks"]), EXIT_REFUSED);
    assert.match(only.output(), /FAILED {2}age: No stable release is 7 days old/);
    assert.equal(await only.pinsText(), await committed());
  } finally {
    await only.dispose();
  }
});

test("pre-releases, drafts and -rc tags never count", async () => {
  const h = await harness();
  try {
    addRelease(h.world, "betterleaks", "v1.11.0", { daysOld: 20 });
    addRelease(h.world, "betterleaks", "v2.0.0-rc.9", { daysOld: 10, prerelease: true });
    addRelease(h.world, "betterleaks", "v2.0.0-rc.10", { daysOld: 10 });
    addRelease(h.world, "betterleaks", "v2.0.0", { daysOld: 10, draft: true });
    assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_OK, h.output());
    assert.match(await h.pinsText(), /"version": "v1\.11\.0"/);
  } finally {
    await h.dispose();
  }
});

test("a mutable release is refused for a tool that needs an immutable one", async () => {
  for (const tool of ["betterleaks", "zizmor"] as const) {
    const h = await harness();
    try {
      addRelease(h.world, tool, "v1.99.0", { immutable: false });
      assert.equal(await h.bump("bump", [tool]), EXIT_REFUSED, tool);
      assert.match(h.output(), /FAILED {2}immutable: v1\.99\.0 isn't an immutable release/);
      assert.equal(await h.pinsText(), await committed());
    } finally {
      await h.dispose();
    }
  }
});

test("a checksum file that disagrees with GitHub's digest is refused", async () => {
  const h = await harness();
  try {
    const name = "betterleaks_1.11.0_linux_x64.tar.gz";
    addRelease(h.world, "betterleaks", "v1.11.0", { projectSha: { [name]: "a".repeat(64) } });
    assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_REFUSED);
    assert.match(
      h.output(),
      /FAILED {2}project-sha256: checksums\.txt disagrees for betterleaks_1\.11\.0_linux_x64/,
    );
  } finally {
    await h.dispose();
  }
});

test("a download whose own hash disagrees with both channels is refused", async () => {
  const h = await harness();
  try {
    const release = addRelease(h.world, "osv-scanner", "v2.8.0", { immutable: false });
    const target = asset(release, "osv-scanner_linux_arm64");
    const served = Buffer.from(target.bytes);
    served[100] = (served[100] ?? 0) ^ 0xff;
    target.served = served;
    assert.equal(await h.bump("bump", ["osv-scanner"]), EXIT_REFUSED);
    assert.match(
      h.output(),
      /FAILED {2}local-hash: The downloaded osv-scanner_linux_arm64 matches neither channel/,
    );
  } finally {
    await h.dispose();
  }
});

test("GitHub's digest disagreeing, or missing, is refused", async () => {
  for (const digest of [`sha256:${"b".repeat(64)}`, null]) {
    const h = await harness();
    try {
      const release = addRelease(h.world, "betterleaks", "v1.11.0");
      asset(release, "betterleaks_1.11.0_windows_x64.zip").digest = digest;
      assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_REFUSED);
      assert.match(h.output(), /FAILED {2}github-digest: GitHub/);
    } finally {
      await h.dispose();
    }
  }
});

test("an attestation subject that disagrees is refused even when gh lets it through", async () => {
  const h = await harness();
  try {
    h.world.ghLax = true;
    const name = "zizmor-x86_64-apple-darwin.tar.gz";
    addRelease(h.world, "zizmor", "v1.33.0", { projectSha: { [name]: "c".repeat(64) } });
    assert.equal(await h.bump("bump", ["zizmor"]), EXIT_REFUSED);
    assert.match(h.output(), /FAILED {2}project-sha256: the attestation's subject disagrees/);
  } finally {
    await h.dispose();
  }
});

const otherWorkflow = (repo: string, tag: string) =>
  `https://github.com/${repo}/.github/workflows/evil.yml@refs/tags/${tag}`;

test("a signer with another workflow or tag fails each verifier", async () => {
  const cases = [
    {
      tool: "betterleaks",
      tag: "v1.11.0",
      options: { signer: otherWorkflow("betterleaks/betterleaks", "v1.11.0") },
    },
    {
      tool: "betterleaks",
      tag: "v1.11.0",
      options: {
        signer: otherWorkflow("betterleaks/betterleaks", "v1.10.0").replace("evil", "release"),
      },
    },
    { tool: "osv-scanner", tag: "v2.8.0", options: { sourceTag: "v2.7.0", immutable: false } },
    {
      tool: "osv-scanner",
      tag: "v2.8.0",
      options: { signer: "https://github.com/someone/builder.yml", immutable: false },
    },
    {
      tool: "zizmor",
      tag: "v1.33.0",
      options: { signer: otherWorkflow("zizmorcore/zizmor", "v1.33.0") },
    },
    { tool: "zizmor", tag: "v1.33.0", options: { sourceTag: "v1.32.0" } },
  ] as const;
  for (const { tool, tag, options } of cases) {
    const h = await harness();
    try {
      addRelease(h.world, tool, tag, options);
      assert.equal(
        await h.bump("bump", [tool]),
        EXIT_REFUSED,
        `${tool} ${JSON.stringify(options)}`,
      );
      assert.match(h.output(), /FAILED {2}signature: /);
      assert.equal(await h.pinsText(), await committed());
    } finally {
      await h.dispose();
    }
  }
});

test("gh's JSON is checked again, so a lax gh can't pass another signer", async () => {
  const h = await harness();
  try {
    h.world.ghLax = true;
    addRelease(h.world, "zizmor", "v1.33.0", {
      signer: otherWorkflow("zizmorcore/zizmor", "v1.33.0"),
    });
    assert.equal(await h.bump("bump", ["zizmor"]), EXIT_REFUSED);
    assert.match(h.output(), /FAILED {2}signature: The attestation for .* has the wrong signer/);
  } finally {
    await h.dispose();
  }
});

test("the verifiers get exact identity flags and a scrubbed environment", async () => {
  const h = await harness();
  try {
    newerReleases(h.world);
    assert.equal(await h.bump(), EXIT_OK);
    const cosign = h.world.calls.find((call) => call.args[0] === "verify-blob");
    assert.ok(cosign);
    assert.ok(cosign.args.includes("--certificate-identity"));
    assert.ok(!cosign.args.some((arg) => arg.includes("regexp")));
    const gh = h.world.calls.find((call) => call.args[0] === "attestation");
    assert.ok(gh?.args.includes("--cert-identity") && !gh.args.includes("--cert-identity-regex"));
    for (const call of h.world.calls) {
      assert.equal(call.env.AWS_SECRET_ACCESS_KEY, undefined);
      if (call.command !== "/fake/bin/gh") assert.equal(call.env.GH_TOKEN, undefined);
    }
    assert.equal(gh?.env.GH_TOKEN, FAKE_TOKEN);
  } finally {
    await h.dispose();
  }
});

test("a missing platform asset is refused", async () => {
  const h = await harness();
  try {
    const release = addRelease(h.world, "betterleaks", "v1.11.0");
    release.assets = release.assets.filter((item) => !item.name.includes("linux_arm64"));
    assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_REFUSED);
    assert.match(
      h.output(),
      /FAILED {2}assets: v1\.11\.0 has no asset betterleaks_1\.11\.0_linux_arm64\.tar\.gz/,
    );
  } finally {
    await h.dispose();
  }
});

test("pins never go down to an older release", async () => {
  const h = await harness();
  try {
    addRelease(h.world, "betterleaks", "v1.10.0", { daysOld: 30 });
    assert.equal(await h.bump("bump", ["betterleaks"]), EXIT_REFUSED);
    assert.match(h.output(), /FAILED {2}downgrade: v1\.10\.0 is older than the pinned v1\.10\.1/);
  } finally {
    await h.dispose();
  }
});

test("the pinned version with other hashes on GitHub is refused, not re-pinned", async () => {
  const h = await harness();
  try {
    addRelease(h.world, "osv-scanner", "v2.7.1", { daysOld: 12, immutable: false });
    assert.equal(await h.bump("bump", ["osv-scanner"]), EXIT_REFUSED);
    assert.match(
      h.output(),
      /FAILED {2}local-hash: pins\.json disagrees with GitHub on publishedAt, win-x64\.size/,
    );
    assert.equal(await h.pinsText(), await committed());
  } finally {
    await h.dispose();
  }
});

test("--check refuses a pins.json whose binary or asset hash was changed", async () => {
  for (const [field, check] of [
    ["binarySha256", "binary"],
    ["sha256", "local-hash"],
  ] as const) {
    const h = await harness();
    try {
      newerReleases(h.world);
      assert.equal(await h.bump(), EXIT_OK);
      const text = await h.pinsText();
      const pins = JSON.parse(text);
      pins.tools.zizmor.platforms["mac-x64"][field] = "d".repeat(64);
      await writeFile(h.pinsPath, `${JSON.stringify(pins, null, 2)}\n`);
      h.lines.length = 0;
      assert.equal(await h.bump("check", ["zizmor"]), EXIT_REFUSED, field);
      assert.match(
        h.output(),
        new RegExp(`FAILED  ${check}: pins\\.json disagrees with GitHub on mac-x64\\.${field}`),
      );
    } finally {
      await h.dispose();
    }
  }
});

test("a gh older than the pinned minimum stops the run as an error, and tokens are never printed", async () => {
  const old = await harness();
  try {
    old.world.ghVersion = "2.101.9";
    addRelease(old.world, "zizmor", "v1.33.0");
    assert.equal(await old.bump("bump", ["zizmor"]), EXIT_ERROR);
    assert.match(old.output(), /ERROR {3}verifier: gh 2\.101\.9 is too old/);
  } finally {
    await old.dispose();
  }
  const h = await harness();
  try {
    const release = addRelease(h.world, "zizmor", "v1.33.0");
    h.world.attestations.delete(sha256(asset(release, "zizmor-x86_64-pc-windows-msvc.zip").bytes));
    assert.equal(await h.bump("bump", ["zizmor"]), EXIT_REFUSED);
    assert.match(h.output(), /no attestations found \(token \[redacted\]\)/);
    assert.ok(!h.output().includes(FAKE_TOKEN));
  } finally {
    await h.dispose();
  }
});

test("an empty release list is refused and a failing API is an error; neither writes", async () => {
  const h = await harness();
  try {
    assert.equal(await h.bump("bump", ["zizmor"]), EXIT_REFUSED);
    assert.match(
      h.output(),
      /FAILED {2}age: No stable release is 7 days old yet \(none is stable\)/,
    );
    const down = { api: async () => new Response("down", { status: 502 }), token: null };
    assert.equal(await h.bump("bump", ["zizmor"], { github: down }), EXIT_ERROR);
    assert.match(h.output(), /ERROR {3}release: GitHub answered HTTP 502/);
    assert.equal(await h.pinsText(), await committed());
  } finally {
    await h.dispose();
  }
});
