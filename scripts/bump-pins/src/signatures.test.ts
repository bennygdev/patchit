import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import type { Run } from "./process.ts";
import { verifyAttestation, verifyCosign, verifySlsa } from "./signatures.ts";

const exits =
  (code: number, stdout: string, stderr = ""): Run =>
  async () => ({ ok: true, code, stdout, stderr, timedOut: false });

const v = (run: Run) => ({ run, cwd: tmpdir(), secrets: [] });
const cosign = {
  cosign: "cosign",
  env: {},
  blob: "sums",
  bundle: "b",
  identity: "id",
  issuer: "iss",
};
const slsa = {
  slsa: "slsa",
  env: {},
  provenance: "p",
  artifacts: ["one", "two"],
  sourceUri: "github.com/o/r",
  sourceTag: "v1.0.0",
  builderId: "builder",
};

// A verifier must both exit 0 and say it verified, so a stub that only exits 0 can't pass
test("cosign and slsa-verifier need exit 0 and their success lines", async () => {
  assert.ok((await verifyCosign(v(exits(0, "", "Verified OK\n")), cosign)).ok);
  assert.equal((await verifyCosign(v(exits(0, "")), cosign)).ok, false);
  assert.equal((await verifyCosign(v(exits(1, "", "Verified OK\n")), cosign)).ok, false);
  const passed =
    "Verifying artifact one: PASSED\nVerifying artifact two: PASSED\nPASSED: SLSA verification passed\n";
  assert.ok((await verifySlsa(v(exits(0, passed)), slsa)).ok);
  const partial = "Verifying artifact one: PASSED\nPASSED: SLSA verification passed\n";
  assert.equal((await verifySlsa(v(exits(0, partial)), slsa)).ok, false);
  const timedOut: Run = async () => ({
    ok: true,
    code: null,
    stdout: "",
    stderr: "",
    timedOut: true,
  });
  const slow = await verifyCosign(v(timedOut), cosign);
  assert.equal(slow.ok ? "" : slow.severity, "error");
});

test("gh's output must be JSON in the expected shape", async () => {
  const req = {
    gh: "gh",
    env: {},
    file: "f",
    name: "f",
    repo: "o/r",
    certIdentity: "https://github.com/o/r/.github/workflows/r.yml@refs/tags/v1.0.0",
    sourceRef: "refs/tags/v1.0.0",
  };
  for (const stdout of ["", "not json", "[]", '[{"verificationResult":{}}]']) {
    const result = await verifyAttestation(v(exits(0, stdout)), req);
    assert.equal(result.ok ? "" : result.check, "signature", stdout);
  }
});
