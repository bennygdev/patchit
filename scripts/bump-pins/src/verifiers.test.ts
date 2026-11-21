import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import type { Run } from "./process.ts";
import { COSIGN, SLSA_VERIFIER, type VerifierPin } from "./verifier-pins.ts";
import { checkGh, fetchVerifier, findGh, GH_FILE_NAME, parseGhVersion } from "./verifiers.ts";

const BUILD = Buffer.from("a verifier build");
const PIN: VerifierPin = {
  name: "cosign",
  repo: "sigstore/cosign",
  version: "v3.1.4",
  platforms: {
    "linux-x64": {
      asset: "cosign-linux-amd64",
      size: BUILD.length,
      sha256: createHash("sha256").update(BUILD).digest("hex"),
    },
  },
};

const serving =
  (body: Buffer): typeof fetch =>
  async () =>
    new Response(new Uint8Array(body), { status: 200 });

test("a verifier runs only when its download matches the pinned SHA-256", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bump-pins-verifier-"));
  try {
    const good = await fetchVerifier(PIN, "linux-x64", {
      download: serving(BUILD),
      dir,
      cacheDirs: [],
    });
    assert.ok(good.ok);
    assert.deepEqual(await readFile(good.value), BUILD);
    await rm(good.value);
    const swapped = Buffer.from(BUILD);
    swapped[0] = 0x41;
    const bad = await fetchVerifier(PIN, "linux-x64", {
      download: serving(swapped),
      dir,
      cacheDirs: [],
    });
    assert.equal(bad.ok ? "" : `${bad.check} ${bad.severity}`, "verifier refused");
    const none = await fetchVerifier(PIN, "win-arm64", {
      download: serving(BUILD),
      dir,
      cacheDirs: [],
    });
    assert.equal(none.ok ? "" : `${none.check} ${none.severity}`, "verifier error");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the pinned verifiers name real assets with full hashes", () => {
  for (const pin of [COSIGN, SLSA_VERIFIER]) {
    assert.match(pin.version, /^v\d+\.\d+\.\d+$/);
    for (const binary of Object.values(pin.platforms)) {
      assert.match(binary.sha256, /^[0-9a-f]{64}$/);
      assert.ok(binary.asset.startsWith(pin.name) && binary.size > 1_000_000);
    }
  }
  assert.equal(COSIGN.platforms["win-arm64"], undefined);
});

test("finds gh only in absolute PATH entries", () => {
  const seen: string[] = [];
  const exists = (path: string) => {
    seen.push(path);
    return path.startsWith(join("/opt", "gh"));
  };
  const path = ["", ".", "relative/bin", join("/opt", "gh")].join(delimiter);
  assert.equal(findGh(path, exists), join("/opt", "gh", GH_FILE_NAME));
  assert.deepEqual(seen, [join("/opt", "gh", GH_FILE_NAME)]);
  assert.equal(findGh(undefined, exists), null);
});

test("needs gh 2.102.0 or later", async () => {
  assert.deepEqual(parseGhVersion("gh version 2.103.2 (2026-10-23)\nhttps://…"), [2, 103, 2]);
  assert.equal(parseGhVersion("hub version 2.14.2"), null);
  const answering =
    (stdout: string, code = 0): Run =>
    async () => ({ ok: true, code, stdout, stderr: "", timedOut: false });
  const version = async (stdout: string, code = 0) => {
    const result = await checkGh(answering(stdout, code), "gh", {}, tmpdir());
    return result.ok ? result.value : result.message;
  };
  assert.equal(await version("gh version 2.102.0 (2026-09-30)"), "2.102.0");
  assert.equal(await version("gh version 3.0.0 (2027-01-01)"), "3.0.0");
  assert.match(await version("gh version 2.101.9 (2026-09-01)"), /too old/);
  assert.match(await version("gh version 1.200.0 (2026-09-01)"), /too old/);
  assert.match(await version("nothing"), /printed no version/);
  assert.match(await version("gh version 2.103.2", 1), /Couldn't run gh/);
});
