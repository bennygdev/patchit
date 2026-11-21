import { createHash } from "node:crypto";
import { type Pins, parsePins } from "../../../src/scanners/install/pins.ts";

export const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

export type TestAsset = {
  asset: string;
  bytes: Buffer;
  archive: "none" | "tar.gz" | "zip";
  entry: string | null;
  binary: Buffer;
};

const identities = {
  "osv-scanner": (version: string) => ({
    kind: "slsa",
    sourceUri: "github.com/google/osv-scanner",
    sourceTag: version,
  }),
  betterleaks: (version: string) => ({
    kind: "cosign",
    certificateIdentity: `https://github.com/betterleaks/betterleaks/.github/workflows/release.yml@refs/tags/${version}`,
    oidcIssuer: "https://token.actions.githubusercontent.com",
  }),
  zizmor: (version: string) => ({
    kind: "github-attestation",
    repo: "zizmorcore/zizmor",
    certIdentity: `https://github.com/zizmorcore/zizmor/.github/workflows/release-binaries.yml@refs/tags/${version}`,
    sourceRef: `refs/tags/${version}`,
  }),
};
const repos = {
  "osv-scanner": "google/osv-scanner",
  betterleaks: "betterleaks/betterleaks",
  zizmor: "zizmorcore/zizmor",
};

type ToolAssets = Partial<Record<string, TestAsset>>;

// Pins for test assets, validated by the same schema as the real pins.json
export function testPins(assets: Partial<Record<keyof typeof repos, ToolAssets>>): Pins {
  const tools = Object.fromEntries(
    (Object.keys(repos) as (keyof typeof repos)[]).map((tool) => {
      const platforms = Object.fromEntries(
        Object.entries(assets[tool] ?? {}).flatMap(([platform, a]) =>
          a === undefined
            ? []
            : [
                [
                  platform,
                  {
                    asset: a.asset,
                    size: a.bytes.length,
                    sha256: sha256(a.bytes),
                    archive: a.archive,
                    entry: a.entry,
                    binarySha256: sha256(a.binary),
                  },
                ],
              ],
        ),
      );
      const version = "v1.0.0";
      return [
        tool,
        {
          repo: repos[tool],
          version,
          publishedAt: "2026-11-01T00:00:00Z",
          immutable: true,
          identity: identities[tool](version),
          platforms,
        },
      ];
    }),
  );
  const parsed = parsePins({ schema: 1, tools });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.pins;
}

export function assetPath(tool: keyof typeof repos, asset: string): string {
  return `/${repos[tool]}/releases/download/v1.0.0/${asset}`;
}
