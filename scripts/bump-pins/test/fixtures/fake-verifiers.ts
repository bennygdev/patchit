import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { z } from "zod";
import type { Run, RunResult } from "../../src/process.ts";
import { GITHUB_OIDC_ISSUER, SLSA_PROVENANCE_V1 } from "../../src/tools.ts";
import { type FakeWorld, sha256 } from "./fake-github.ts";

const BOOLEAN_FLAGS = new Set(["--deny-self-hosted-runners"]);

type Parsed = { flags: Map<string, string | true>; positional: string[] };

function parse(args: readonly string[]): Parsed {
  const flags = new Map<string, string | true>();
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (!arg.startsWith("--")) positional.push(arg);
    else if (BOOLEAN_FLAGS.has(arg)) flags.set(arg, true);
    else flags.set(arg, args[++i] ?? "");
  }
  return { flags, positional };
}

const done = (stdout: string, stderr = ""): RunResult => ({
  ok: true,
  code: 0,
  stdout,
  stderr,
  timedOut: false,
});
const fail = (stderr: string): RunResult => ({
  ok: true,
  code: 1,
  stdout: "",
  stderr,
  timedOut: false,
});

// Like the real tools: an exact flag must equal the signer; a -regexp flag would match a pattern
function identityMatches(parsed: Parsed, exact: string, regexp: string, actual: string): boolean {
  const want = parsed.flags.get(exact);
  if (typeof want === "string") return want === actual;
  const pattern = parsed.flags.get(regexp);
  return typeof pattern === "string" && new RegExp(pattern).test(actual);
}

const bundle = z.object({ san: z.string(), issuer: z.string(), blobSha256: z.string() });
const provenance = z.object({
  sourceUri: z.string(),
  sourceTag: z.string(),
  builderId: z.string(),
  subjects: z.record(z.string(), z.string()),
});

async function cosign(args: readonly string[]): Promise<RunResult> {
  const parsed = parse(args);
  const signed = bundle.parse(
    JSON.parse(await readFile(String(parsed.flags.get("--bundle")), "utf8")),
  );
  const blob = parsed.positional[1] ?? "";
  if (sha256(await readFile(blob)) !== signed.blobSha256) return fail("Error: invalid signature\n");
  if (
    !identityMatches(parsed, "--certificate-identity", "--certificate-identity-regexp", signed.san)
  ) {
    return fail(`Error: no matching CertificateIdentity found, got "${signed.san}"\n`);
  }
  if (parsed.flags.get("--certificate-oidc-issuer") !== signed.issuer) {
    return fail("Error: issuer\n");
  }
  return done("", "Verified OK\n");
}

async function slsaVerifier(args: readonly string[]): Promise<RunResult> {
  const parsed = parse(args);
  const prov = provenance.parse(
    JSON.parse(await readFile(String(parsed.flags.get("--provenance-path")), "utf8")),
  );
  if (parsed.flags.get("--source-uri") !== prov.sourceUri) {
    return fail("FAILED: source does not match provenance\n");
  }
  if (parsed.flags.get("--source-tag") !== prov.sourceTag) {
    return fail("FAILED: tag used to generate the binary does not match provenance\n");
  }
  const builder = parsed.flags.get("--builder-id");
  if (typeof builder === "string" && !prov.builderId.startsWith(`${builder}@`)) {
    return fail("FAILED: untrusted builder\n");
  }
  let out = "";
  for (const path of parsed.positional.slice(1)) {
    if (prov.subjects[basename(path)] !== sha256(await readFile(path))) {
      return fail(`FAILED: SLSA verification failed: expected hash not found for ${path}\n`);
    }
    out += `Verified build using builder "${prov.builderId}" at commit 02f96a40\nVerifying artifact ${path}: PASSED\n\n`;
  }
  return done(`${out}PASSED: SLSA verification passed\n`);
}

async function gh(
  world: FakeWorld,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<RunResult> {
  if (args[0] === "--version") {
    return done(`gh version ${world.ghVersion} (2026-10-23)\nhttps://github.com/cli/cli\n`);
  }
  const parsed = parse(args.slice(2));
  const file = parsed.positional[0] ?? "";
  const found = world.attestations.get(sha256(await readFile(file)));
  // A misbehaving tool that echoes its token; the tool's own output filter must cut it
  if (found === undefined) {
    return fail(`Error: no attestations found (token ${env.GH_TOKEN ?? "none"})\n`);
  }
  if (!world.ghLax) {
    const checks = [
      parsed.flags.get("--repo") === found.repo,
      identityMatches(parsed, "--cert-identity", "--cert-identity-regex", found.san),
      parsed.flags.get("--source-ref") === found.sourceRef,
      parsed.flags.get("--cert-oidc-issuer") === GITHUB_OIDC_ISSUER,
      parsed.flags.get("--deny-self-hosted-runners") !== true || found.runner === "github-hosted",
    ];
    if (checks.includes(false)) {
      return fail("Error: verifying with issuer: certificate identity mismatch\n");
    }
  }
  const certificate = {
    subjectAlternativeName: found.san,
    issuer: GITHUB_OIDC_ISSUER,
    sourceRepositoryURI: `https://github.com/${found.repo}`,
    sourceRepositoryRef: found.sourceRef,
    runnerEnvironment: found.runner,
  };
  const statement = {
    predicateType: SLSA_PROVENANCE_V1,
    subject: found.subjects.map((subject) => ({
      name: subject.name,
      digest: { sha256: subject.sha },
    })),
  };
  return done(
    JSON.stringify([
      { attestation: {}, verificationResult: { signature: { certificate }, statement } },
    ]),
  );
}

export const FAKE_GH = "/fake/bin/gh";

export function fakeRun(world: FakeWorld): Run {
  return async (req) => {
    world.calls.push({ command: req.command, args: [...req.args], env: req.env });
    const name = basename(req.command);
    if (name.startsWith("cosign")) return cosign(req.args);
    if (name.startsWith("slsa-verifier")) return slsaVerifier(req.args);
    if (req.command === FAKE_GH) return gh(world, req.args, req.env);
    return { ok: false, message: "no such program" };
  };
}
