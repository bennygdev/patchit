import type { PlatformName } from "@patchit/core/scanners/install/pins";

export type PinnedBinary = { asset: string; size: number; sha256: string };

export type VerifierPin = {
  name: "cosign" | "slsa-verifier";
  repo: string;
  version: string;
  platforms: Partial<Record<PlatformName, PinnedBinary>>;
};

// DESIGN.md §4.7: verifiers are pinned too; each hash matched their checksums and GitHub's digest
export const COSIGN: VerifierPin = {
  name: "cosign",
  repo: "sigstore/cosign",
  version: "v3.1.4",
  platforms: {
    "win-x64": {
      asset: "cosign-windows-amd64.exe",
      size: 191066624,
      sha256: "cbe953787074611f1334cbf37dc1cf953995bb8c45398eb4fc7bb781d29c1f2a",
    },
    "linux-x64": {
      asset: "cosign-linux-amd64",
      size: 145688404,
      sha256: "424e2c97d0b45fd7a6b608a87f090f35633f4c23ece5f092d48bba11aaf4bbfa",
    },
    "linux-arm64": {
      asset: "cosign-linux-arm64",
      size: 136437761,
      sha256: "ade83b7aac62e131cacfe96d958948b2150cc9efec46a570a2649b8e27dedad2",
    },
    "mac-x64": {
      asset: "cosign-darwin-amd64",
      size: 105951973,
      sha256: "9d1e4abe2b6be279ed0d2ff706fde1ccd738747c834e3e6d44039c238867334f",
    },
    "mac-arm64": {
      asset: "cosign-darwin-arm64",
      size: 99023586,
      sha256: "9f9b8cd557cf2e5b3df3373a00baa005a86b02391e3e06dd0ce37b3a1533d3a4",
    },
  },
};

export const SLSA_VERIFIER: VerifierPin = {
  name: "slsa-verifier",
  repo: "slsa-framework/slsa-verifier",
  version: "v2.7.1",
  platforms: {
    "win-x64": {
      asset: "slsa-verifier-windows-amd64.exe",
      size: 33884672,
      sha256: "1d8f61ad747ecc3d375d2a563cebf2991748b7da1a9bda9a500804c3c499e3c0",
    },
    "win-arm64": {
      asset: "slsa-verifier-windows-arm64.exe",
      size: 32267264,
      sha256: "44144e98328d221f0490ef6b4a58a465defe8f697f387abbbf07ef5adb68d4ac",
    },
    "linux-x64": {
      asset: "slsa-verifier-linux-amd64",
      size: 33291668,
      sha256: "946dbec729094195e88ef78e1734324a27869f03e2c6bd2f61cbc06bd5350339",
    },
    "linux-arm64": {
      asset: "slsa-verifier-linux-arm64",
      size: 32124269,
      sha256: "5d3b2349ede7bfec19e7a21569f18b9f7410145ad12e9584b175370669e14061",
    },
    "mac-x64": {
      asset: "slsa-verifier-darwin-amd64",
      size: 33401904,
      sha256: "4baf25415727821f847a38bccedc86c3e5b17cbfc2eb534cd554feb6c856d6f1",
    },
    "mac-arm64": {
      asset: "slsa-verifier-darwin-arm64",
      size: 32395890,
      sha256: "39abfcf5f1d690c3e889ce3d2d6a8b87711424d83368511868d414e8f8bcb05c",
    },
  },
};

// gh 2.102.0 fixed `--source-ref` matching case-insensitively (GHSA-4mq3-hpgx-9cx8)
export const GH_MIN_VERSION: readonly [number, number, number] = [2, 102, 0];

export function verifierUrl(pin: VerifierPin, binary: PinnedBinary): string {
  return `https://github.com/${pin.repo}/releases/download/${pin.version}/${binary.asset}`;
}
