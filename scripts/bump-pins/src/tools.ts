import type { PlatformName, ToolName, ToolPin } from "@patchit/core/scanners/install/pins";

export const GITHUB_OIDC_ISSUER = "https://token.actions.githubusercontent.com";
export const SLSA_PROVENANCE_V1 = "https://slsa.dev/provenance/v1";
// slsa-verifier accepts several trusted builders; OSV-Scanner's releases come from this one
export const SLSA_GENERIC_BUILDER =
  "https://github.com/slsa-framework/slsa-github-generator/.github/workflows/generator_generic_slsa3.yml";

export type PlatformAsset =
  | { asset: string; archive: "none"; entry: null }
  | { asset: string; archive: "tar.gz" | "zip"; entry: string };

export type Signer =
  | { kind: "cosign"; workflow: string; blob: string; bundle: string }
  | { kind: "slsa"; builderId: string; provenance: string }
  | { kind: "github-attestation"; workflow: string };

export type ImmutableRule = { required: true } | { required: false; reason: string };

export type ToolSpec = {
  tool: ToolName;
  label: string;
  repo: string;
  immutable: ImmutableRule;
  checksums: string | null;
  signer: Signer;
  platforms: (version: string) => Partial<Record<PlatformName, PlatformAsset>>;
};

const bare = (asset: string): PlatformAsset => ({ asset, archive: "none", entry: null });
const packed = (asset: string, archive: "tar.gz" | "zip", entry: string): PlatformAsset => ({
  asset,
  archive,
  entry,
});

// DESIGN.md §4.1: the assets each tool publishes per platform; a rename fails the bump for review
export const TOOL_SPECS: Readonly<Record<ToolName, ToolSpec>> = {
  "osv-scanner": {
    tool: "osv-scanner",
    label: "OSV-Scanner",
    repo: "google/osv-scanner",
    immutable: {
      required: false,
      reason: "OSV-Scanner doesn't publish immutable releases; accepted as a known exception",
    },
    checksums: "osv-scanner_SHA256SUMS",
    signer: { kind: "slsa", builderId: SLSA_GENERIC_BUILDER, provenance: "multiple.intoto.jsonl" },
    platforms: () => ({
      "win-x64": bare("osv-scanner_windows_amd64.exe"),
      "win-arm64": bare("osv-scanner_windows_arm64.exe"),
      "linux-x64": bare("osv-scanner_linux_amd64"),
      "linux-arm64": bare("osv-scanner_linux_arm64"),
      "mac-x64": bare("osv-scanner_darwin_amd64"),
      "mac-arm64": bare("osv-scanner_darwin_arm64"),
    }),
  },
  betterleaks: {
    tool: "betterleaks",
    label: "Betterleaks",
    repo: "betterleaks/betterleaks",
    immutable: { required: true },
    checksums: "checksums.txt",
    signer: {
      kind: "cosign",
      workflow: "release.yml",
      blob: "checksums.txt",
      bundle: "checksums.txt.sigstore.json",
    },
    platforms: (version) => {
      const prefix = `betterleaks_${version.replace(/^v/, "")}`;
      return {
        "win-x64": packed(`${prefix}_windows_x64.zip`, "zip", "betterleaks.exe"),
        "win-arm64": packed(`${prefix}_windows_arm64.zip`, "zip", "betterleaks.exe"),
        "linux-x64": packed(`${prefix}_linux_x64.tar.gz`, "tar.gz", "betterleaks"),
        "linux-arm64": packed(`${prefix}_linux_arm64.tar.gz`, "tar.gz", "betterleaks"),
        "mac-x64": packed(`${prefix}_darwin_x64.tar.gz`, "tar.gz", "betterleaks"),
        "mac-arm64": packed(`${prefix}_darwin_arm64.tar.gz`, "tar.gz", "betterleaks"),
      };
    },
  },
  zizmor: {
    tool: "zizmor",
    label: "zizmor",
    repo: "zizmorcore/zizmor",
    immutable: { required: true },
    checksums: null,
    signer: { kind: "github-attestation", workflow: "release-binaries.yml" },
    // No Windows on Arm build exists (DESIGN.md §4.1)
    platforms: () => ({
      "win-x64": packed("zizmor-x86_64-pc-windows-msvc.zip", "zip", "zizmor.exe"),
      "linux-x64": packed("zizmor-x86_64-unknown-linux-gnu.tar.gz", "tar.gz", "zizmor"),
      "linux-arm64": packed("zizmor-aarch64-unknown-linux-gnu.tar.gz", "tar.gz", "zizmor"),
      "mac-x64": packed("zizmor-x86_64-apple-darwin.tar.gz", "tar.gz", "zizmor"),
      "mac-arm64": packed("zizmor-aarch64-apple-darwin.tar.gz", "tar.gz", "zizmor"),
    }),
  },
};

export function workflowIdentity(repo: string, workflow: string, version: string): string {
  return `https://github.com/${repo}/.github/workflows/${workflow}@refs/tags/${version}`;
}

// DESIGN.md §4.7: the exact signer for this repo, workflow file and tag, never a pattern
export function expectedIdentity(spec: ToolSpec, version: string): ToolPin["identity"] {
  const signer = spec.signer;
  switch (signer.kind) {
    case "cosign":
      return {
        kind: "cosign",
        certificateIdentity: workflowIdentity(spec.repo, signer.workflow, version),
        oidcIssuer: GITHUB_OIDC_ISSUER,
      };
    case "slsa":
      return { kind: "slsa", sourceUri: `github.com/${spec.repo}`, sourceTag: version };
    case "github-attestation":
      return {
        kind: "github-attestation",
        repo: spec.repo,
        certIdentity: workflowIdentity(spec.repo, signer.workflow, version),
        sourceRef: `refs/tags/${version}`,
      };
  }
}

// Every file the signature step needs besides the platform assets
export function metadataAssets(spec: ToolSpec): string[] {
  const names = spec.checksums === null ? [] : [spec.checksums];
  const signer = spec.signer;
  if (signer.kind === "cosign") {
    for (const name of [signer.blob, signer.bundle]) if (!names.includes(name)) names.push(name);
  }
  if (signer.kind === "slsa") names.push(signer.provenance);
  return names;
}
