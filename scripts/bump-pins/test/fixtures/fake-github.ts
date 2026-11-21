import { createHash } from "node:crypto";
import { PLATFORM_NAMES, type ToolName } from "@patchit/core/scanners/install/pins";
import {
  GITHUB_OIDC_ISSUER,
  SLSA_GENERIC_BUILDER,
  TOOL_SPECS,
  workflowIdentity,
} from "../../src/tools.ts";
import type { VerifierPin } from "../../src/verifier-pins.ts";
import { tarGz, zipStored } from "./archives.ts";

export const NOW = new Date("2026-11-21T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

export function daysAgo(days: number): string {
  return new Date(NOW.getTime() - days * DAY_MS).toISOString().replace(".000Z", "Z");
}

export function sha256(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export type FakeAsset = {
  name: string;
  bytes: Buffer;
  // What the download serves and what GitHub's API lists, when a test makes them differ
  served?: Buffer;
  digest?: string | null;
  updatedAt?: string;
};

export type FakeRelease = {
  repo: string;
  tag: string;
  publishedAt: string;
  prerelease: boolean;
  draft: boolean;
  immutable: boolean;
  assets: FakeAsset[];
};

export type Attestation = {
  san: string;
  repo: string;
  sourceRef: string;
  runner: string;
  subjects: { name: string; sha: string }[];
};

export type FakeWorld = {
  releases: FakeRelease[];
  attestations: Map<string, Attestation>;
  // gh exits 0 without checking anything, so only the tool's own JSON checks stand
  ghLax: boolean;
  ghVersion: string;
  calls: { command: string; args: string[]; env: Readonly<Record<string, string>> }[];
  verifierBytes: Map<string, Buffer>;
};

export function newWorld(): FakeWorld {
  const verifierBytes = new Map([
    ["cosign-linux-amd64", Buffer.from("fake cosign build")],
    ["slsa-verifier-linux-amd64", Buffer.from("fake slsa-verifier build")],
  ]);
  return {
    releases: [],
    attestations: new Map(),
    ghLax: false,
    ghVersion: "2.103.2",
    calls: [],
    verifierBytes,
  };
}

export function fakeVerifierPins(world: FakeWorld): { cosign: VerifierPin; slsa: VerifierPin } {
  const pin = (name: VerifierPin["name"], repo: string, version: string, asset: string) => {
    const bytes = world.verifierBytes.get(asset) ?? Buffer.alloc(0);
    return {
      name,
      repo,
      version,
      platforms: { "linux-x64": { asset, size: bytes.length, sha256: sha256(bytes) } },
    };
  };
  return {
    cosign: pin("cosign", "sigstore/cosign", "v3.1.4", "cosign-linux-amd64"),
    slsa: pin(
      "slsa-verifier",
      "slsa-framework/slsa-verifier",
      "v2.7.1",
      "slsa-verifier-linux-amd64",
    ),
  };
}

export type ReleaseOptions = {
  daysOld?: number;
  prerelease?: boolean;
  draft?: boolean;
  immutable?: boolean;
  // The signer the fake verifiers will see, when a test wants the wrong one
  signer?: string;
  sourceTag?: string;
  // What the checksum file, provenance or attestation says, per asset name
  projectSha?: Record<string, string>;
};

// 4 KiB that gzip can't shrink, so the archives stay inside the 4x unpacking cap
export function binaryBytes(tool: ToolName, tag: string, platform: string): Buffer {
  const seed = `${tool} ${tag} ${platform}`;
  const blocks = Array.from({ length: 128 }, (_, i) =>
    createHash("sha256").update(`${seed} ${i}`).digest(),
  );
  return Buffer.concat(blocks);
}

export function addRelease(
  world: FakeWorld,
  tool: ToolName,
  tag: string,
  options: ReleaseOptions = {},
): FakeRelease {
  const spec = TOOL_SPECS[tool];
  const wanted = spec.platforms(tag);
  const assets: FakeAsset[] = [];
  for (const platform of PLATFORM_NAMES) {
    const p = wanted[platform];
    if (p === undefined) continue;
    const binary = binaryBytes(tool, tag, platform);
    const bytes =
      p.archive === "none"
        ? binary
        : p.archive === "tar.gz"
          ? tarGz(p.entry, binary)
          : zipStored(p.entry, binary);
    assets.push({ name: p.asset, bytes });
  }
  const said = (asset: FakeAsset) => options.projectSha?.[asset.name] ?? sha256(asset.bytes);
  const binaries = [...assets];
  if (spec.checksums !== null) {
    const text = binaries.map((asset) => `${said(asset)}  ${asset.name}\n`).join("");
    assets.push({ name: spec.checksums, bytes: Buffer.from(text) });
  }
  const signer = spec.signer;
  if (signer.kind === "cosign") {
    const blob = assets.find((asset) => asset.name === signer.blob)?.bytes ?? Buffer.alloc(0);
    const san = options.signer ?? workflowIdentity(spec.repo, signer.workflow, tag);
    const bundle = { fake: "bundle", san, issuer: GITHUB_OIDC_ISSUER, blobSha256: sha256(blob) };
    assets.push({ name: signer.bundle, bytes: Buffer.from(JSON.stringify(bundle)) });
  }
  if (signer.kind === "slsa") {
    const subjects = Object.fromEntries(binaries.map((asset) => [asset.name, said(asset)]));
    const provenance = {
      fake: "provenance",
      sourceUri: `github.com/${spec.repo}`,
      sourceTag: options.sourceTag ?? tag,
      builderId: `${options.signer ?? SLSA_GENERIC_BUILDER}@refs/tags/v2.1.0`,
      subjects,
    };
    assets.push({ name: signer.provenance, bytes: Buffer.from(JSON.stringify(provenance)) });
  }
  if (signer.kind === "github-attestation") {
    const attestation: Attestation = {
      san: options.signer ?? workflowIdentity(spec.repo, signer.workflow, tag),
      repo: spec.repo,
      sourceRef: `refs/tags/${options.sourceTag ?? tag}`,
      runner: "github-hosted",
      subjects: binaries.map((asset) => ({ name: asset.name, sha: said(asset) })),
    };
    for (const asset of binaries) world.attestations.set(sha256(asset.bytes), attestation);
  }
  const release: FakeRelease = {
    repo: spec.repo,
    tag,
    publishedAt: daysAgo(options.daysOld ?? 10),
    prerelease: options.prerelease ?? false,
    draft: options.draft ?? false,
    immutable: options.immutable ?? spec.immutable.required,
    assets,
  };
  world.releases.push(release);
  return release;
}

export function asset(release: FakeRelease, name: string): FakeAsset {
  const found = release.assets.find((item) => item.name === name);
  if (found === undefined) throw new Error(`no fake asset ${name}`);
  return found;
}

function releaseJson(release: FakeRelease) {
  return {
    tag_name: release.tag,
    draft: release.draft,
    prerelease: release.prerelease,
    immutable: release.immutable,
    published_at: release.publishedAt,
    body: "Release notes",
    assets: release.assets.map((item) => ({
      name: item.name,
      size: item.bytes.length,
      state: "uploaded",
      digest: item.digest === undefined ? `sha256:${sha256(item.bytes)}` : item.digest,
      created_at: release.publishedAt,
      updated_at: item.updatedAt ?? release.publishedAt,
    })),
  };
}

const json = (value: unknown) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

// GitHub's releases API: the newest first, as the real list is
export function fakeApi(world: FakeWorld): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    const list = /^\/repos\/([^/]+\/[^/]+)\/releases$/.exec(url.pathname);
    if (url.origin === "https://api.github.com" && list !== null) {
      const releases = world.releases.filter((release) => release.repo === list[1]);
      return json(releases.reverse().map(releaseJson));
    }
    const byTag = /^\/repos\/([^/]+\/[^/]+)\/releases\/tags\/([^/]+)$/.exec(url.pathname);
    const found = world.releases.find(
      (release) =>
        byTag !== null && release.repo === byTag[1] && release.tag === byTag[2] && !release.draft,
    );
    return found === undefined
      ? new Response("Not Found", { status: 404 })
      : json(releaseJson(found));
  };
}

export function fakeDownload(world: FakeWorld): typeof fetch {
  return async (input) => {
    const url = new URL(String(input));
    const match = /^\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (url.origin !== "https://github.com" || match === null) {
      return new Response("no", { status: 404 });
    }
    const [, repo, tag, name = ""] = match;
    const release = world.releases.find((item) => item.repo === repo && item.tag === tag);
    const found = release?.assets.find((item) => item.name === name);
    const bytes = world.verifierBytes.get(name) ?? found?.served ?? found?.bytes;
    if (bytes === undefined) return new Response("Not Found", { status: 404 });
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { "content-length": String(bytes.length) },
    });
  };
}
