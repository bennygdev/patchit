import { z } from "zod";
import { type CheckFailure, errored, type Outcome, ok, refused } from "./checks.ts";
import { outputLines, type Run, type RunResult } from "./process.ts";
import { GITHUB_OIDC_ISSUER, SLSA_PROVENANCE_V1 } from "./tools.ts";

export type VerifierRun = {
  readonly run: Run;
  readonly cwd: string;
  readonly secrets: readonly string[];
};

export type Verified = { lines: string[] };

function failure(name: string, result: RunResult, secrets: readonly string[]): CheckFailure {
  if (!result.ok) return errored("signature", `${name}: ${result.message}.`);
  if (result.timedOut) return errored("signature", `${name} took too long and was stopped.`);
  const tail = outputLines(result, secrets).slice(-6).join(" | ");
  return refused("signature", `${name} refused it (exit ${result.code}): ${tail}`);
}

export type CosignRequest = {
  cosign: string;
  env: Readonly<Record<string, string>>;
  blob: string;
  bundle: string;
  identity: string;
  issuer: string;
};

// Exact flags only: --certificate-identity, never the -regexp form
export async function verifyCosign(v: VerifierRun, req: CosignRequest): Promise<Outcome<Verified>> {
  const args = [
    "verify-blob",
    "--bundle",
    req.bundle,
    "--certificate-identity",
    req.identity,
    "--certificate-oidc-issuer",
    req.issuer,
    req.blob,
  ];
  const result = await v.run({ command: req.cosign, args, env: req.env, cwd: v.cwd });
  const lines = result.ok ? outputLines(result, v.secrets) : [];
  if (!result.ok || result.code !== 0 || !lines.includes("Verified OK")) {
    return failure("cosign verify-blob", result, v.secrets);
  }
  return ok({ lines });
}

export type SlsaRequest = {
  slsa: string;
  env: Readonly<Record<string, string>>;
  provenance: string;
  artifacts: readonly string[];
  sourceUri: string;
  sourceTag: string;
  builderId: string;
};

export async function verifySlsa(v: VerifierRun, req: SlsaRequest): Promise<Outcome<Verified>> {
  const args = [
    "verify-artifact",
    "--provenance-path",
    req.provenance,
    "--source-uri",
    req.sourceUri,
    "--source-tag",
    req.sourceTag,
    "--builder-id",
    req.builderId,
    ...req.artifacts,
  ];
  const result = await v.run({ command: req.slsa, args, env: req.env, cwd: v.cwd });
  const lines = result.ok ? outputLines(result, v.secrets) : [];
  const each = req.artifacts.every((path) => lines.includes(`Verifying artifact ${path}: PASSED`));
  if (
    !result.ok ||
    result.code !== 0 ||
    !each ||
    !lines.includes("PASSED: SLSA verification passed")
  ) {
    return failure("slsa-verifier verify-artifact", result, v.secrets);
  }
  return ok({ lines });
}

const ghResults = z
  .array(
    z.object({
      verificationResult: z.object({
        signature: z.object({
          certificate: z.object({
            subjectAlternativeName: z.string(),
            issuer: z.string(),
            sourceRepositoryURI: z.string(),
            sourceRepositoryRef: z.string(),
            runnerEnvironment: z.string(),
          }),
        }),
        statement: z.object({
          predicateType: z.string(),
          subject: z.array(
            z.object({ name: z.string(), digest: z.record(z.string(), z.string()) }),
          ),
        }),
      }),
    }),
  )
  .min(1);

export type AttestationRequest = {
  gh: string;
  env: Readonly<Record<string, string>>;
  file: string;
  name: string;
  repo: string;
  certIdentity: string;
  sourceRef: string;
};

export type Attested = Verified & { subjectSha256: string };

// gh checks the identity itself; its JSON is checked again here, exactly and case-sensitively
export async function verifyAttestation(
  v: VerifierRun,
  req: AttestationRequest,
): Promise<Outcome<Attested>> {
  const args = [
    "attestation",
    "verify",
    req.file,
    "--hostname",
    "github.com",
    "--repo",
    req.repo,
    "--cert-identity",
    req.certIdentity,
    "--cert-oidc-issuer",
    GITHUB_OIDC_ISSUER,
    "--source-ref",
    req.sourceRef,
    "--predicate-type",
    SLSA_PROVENANCE_V1,
    "--deny-self-hosted-runners",
    "--format",
    "json",
  ];
  const result = await v.run({ command: req.gh, args, env: req.env, cwd: v.cwd });
  if (!result.ok || result.code !== 0) return failure("gh attestation verify", result, v.secrets);
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return refused("signature", "gh attestation verify printed no JSON.");
  }
  const parsed = ghResults.safeParse(json);
  if (!parsed.success) {
    return refused("signature", "gh attestation verify's JSON isn't the expected shape.");
  }
  let subjectSha256: string | null = null;
  for (const { verificationResult: result } of parsed.data) {
    const cert = result.signature.certificate;
    const mismatch = [
      cert.subjectAlternativeName === req.certIdentity
        ? null
        : `signer ${cert.subjectAlternativeName}`,
      cert.issuer === GITHUB_OIDC_ISSUER ? null : `issuer ${cert.issuer}`,
      cert.sourceRepositoryURI === `https://github.com/${req.repo}`
        ? null
        : `repository ${cert.sourceRepositoryURI}`,
      cert.sourceRepositoryRef === req.sourceRef ? null : `ref ${cert.sourceRepositoryRef}`,
      cert.runnerEnvironment === "github-hosted" ? null : `runner ${cert.runnerEnvironment}`,
      result.statement.predicateType === SLSA_PROVENANCE_V1
        ? null
        : `predicate ${result.statement.predicateType}`,
    ].filter((item) => item !== null);
    if (mismatch.length > 0) {
      return refused(
        "signature",
        `The attestation for ${req.name} has the wrong ${mismatch.join(", ")}.`,
      );
    }
    const subject = result.statement.subject.find((item) => item.name === req.name);
    const sha = subject?.digest.sha256;
    if (sha !== undefined) {
      if (subjectSha256 !== null && subjectSha256 !== sha) {
        return refused("project-sha256", `Two attestations give ${req.name} different SHA-256s.`);
      }
      subjectSha256 = sha;
    }
  }
  if (subjectSha256 === null) {
    return refused("project-sha256", `No verified attestation names ${req.name} as its subject.`);
  }
  const first = parsed.data[0]?.verificationResult.signature.certificate;
  const lines = [
    `exit 0, ${parsed.data.length} attestation(s) verified`,
    `signer ${first?.subjectAlternativeName ?? ""}, source ref ${first?.sourceRepositoryRef ?? ""}`,
  ];
  return ok({ lines, subjectSha256 });
}
