import { mkdir } from "node:fs/promises";
import { join, sep } from "node:path";
import type { ToolPin } from "@patchit/core/scanners/install/pins";
import { compareChannels } from "./channels.ts";
import { type Log, type Outcome, ok, passed, refused } from "./checks.ts";
import type { Downloaded } from "./downloads.ts";
import { githubSha256 } from "./github.ts";
import { ghEnv, type Run, sigstoreEnv } from "./process.ts";
import type { PlannedRelease } from "./release-rules.ts";
import { verifyAttestation, verifyCosign, verifySlsa } from "./signatures.ts";
import type { ToolSpec } from "./tools.ts";

export type Verifiers = {
  readonly cosign: () => Promise<Outcome<string>>;
  readonly slsa: () => Promise<Outcome<string>>;
  readonly gh: () => Promise<Outcome<string>>;
};

export type SignatureDeps = {
  readonly run: Run;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly secrets: readonly string[];
  readonly verifiers: Verifiers;
  readonly log: Log;
};

function path(files: Downloaded, name: string): string {
  const file = files.get(name);
  if (file === undefined) throw new Error(`${name} wasn't downloaded`);
  return file.path;
}

// Paths inside the temp folder are shown relative to it, to keep the lines short
function show(log: Log, tool: string, lines: readonly string[], workDir: string): void {
  for (const line of lines) log(`          ${tool}: ${line.split(`${workDir}${sep}`).join("")}`);
}

// DESIGN.md §4.7: each tool's own verifier, held to the exact identity for this repo and tag
export async function verifySignature(
  spec: ToolSpec,
  plan: PlannedRelease,
  files: Downloaded,
  identity: ToolPin["identity"],
  workDir: string,
  deps: SignatureDeps,
): Promise<Outcome<void>> {
  const v = { run: deps.run, cwd: workDir, secrets: deps.secrets };
  const home = join(workDir, "verifier-home");
  await mkdir(join(home, "tmp"), { recursive: true });
  const signer = spec.signer;

  if (signer.kind === "cosign" && identity.kind === "cosign") {
    const cosign = await deps.verifiers.cosign();
    if (!cosign.ok) return cosign;
    const result = await verifyCosign(v, {
      cosign: cosign.value,
      env: sigstoreEnv(deps.env, home),
      blob: path(files, signer.blob),
      bundle: path(files, signer.bundle),
      identity: identity.certificateIdentity,
      issuer: identity.oidcIssuer,
    });
    if (!result.ok) return result;
    show(deps.log, "cosign", result.value.lines, workDir);
    passed(deps.log, "signature", `${signer.blob} signed by ${identity.certificateIdentity}`);
    return ok(undefined);
  }

  if (signer.kind === "slsa" && identity.kind === "slsa") {
    const slsa = await deps.verifiers.slsa();
    if (!slsa.ok) return slsa;
    const result = await verifySlsa(v, {
      slsa: slsa.value,
      env: sigstoreEnv(deps.env, home),
      provenance: path(files, signer.provenance),
      artifacts: plan.platforms.map(([, platform]) => path(files, platform.asset)),
      sourceUri: identity.sourceUri,
      sourceTag: identity.sourceTag,
      builderId: signer.builderId,
    });
    if (!result.ok) return result;
    show(deps.log, "slsa-verifier", result.value.lines, workDir);
    passed(
      deps.log,
      "signature",
      `SLSA provenance from ${identity.sourceUri} at ${identity.sourceTag}`,
    );
    return ok(undefined);
  }

  if (signer.kind === "github-attestation" && identity.kind === "github-attestation") {
    const gh = await deps.verifiers.gh();
    if (!gh.ok) return gh;
    const env = ghEnv(deps.env, join(workDir, "gh-cache"));
    for (const [, platform] of plan.platforms) {
      const name = platform.asset;
      const file = files.get(name);
      const asset = plan.assets.get(name);
      if (file === undefined || asset === undefined) throw new Error(`${name} wasn't downloaded`);
      const result = await verifyAttestation(v, {
        gh: gh.value,
        env,
        file: file.path,
        name,
        repo: identity.repo,
        certIdentity: identity.certIdentity,
        sourceRef: identity.sourceRef,
      });
      if (!result.ok) return result;
      show(deps.log, `gh (${name})`, result.value.lines, workDir);
      const channels = compareChannels({
        name,
        local: file.sha256,
        github: githubSha256(asset),
        project: result.value.subjectSha256,
        projectLabel: "the attestation's subject",
      });
      if (!channels.ok) return channels;
    }
    passed(deps.log, "signature", `every asset attested by ${identity.certIdentity}`);
    passed(deps.log, "project-sha256", "every asset matches its attestation's subject");
    return ok(undefined);
  }

  return refused("signature", `${spec.label}'s identity isn't a ${signer.kind} identity.`);
}
