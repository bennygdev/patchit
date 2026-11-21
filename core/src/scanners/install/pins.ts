import { readFile } from "node:fs/promises";
import { z } from "zod";

export const TOOL_NAMES = ["osv-scanner", "betterleaks", "zizmor"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export const PLATFORM_NAMES = [
  "win-x64",
  "win-arm64",
  "linux-x64",
  "linux-arm64",
  "mac-x64",
  "mac-arm64",
] as const;
export type PlatformName = (typeof PLATFORM_NAMES)[number];

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
// Stable releases only: a pre-release suffix such as -rc.9 can't be pinned
const version = z.string().regex(/^v\d+\.\d+\.\d+$/);
// Every segment starts with a letter or digit, so `.`, `..` and hidden names can't appear
const segment = "[A-Za-z0-9][A-Za-z0-9._-]*";
const assetName = z.string().regex(new RegExp(`^${segment}$`));
const entryName = z.string().regex(new RegExp(`^${segment}(/${segment})*$`));

const common = {
  asset: assetName,
  size: z.number().int().positive(),
  sha256,
  binarySha256: sha256,
};
const barePin = z
  .strictObject({ ...common, archive: z.literal("none"), entry: z.null() })
  .refine((pin) => pin.binarySha256 === pin.sha256, {
    message: "a bare binary's binarySha256 is its sha256",
  });
const archivePin = z.strictObject({
  ...common,
  archive: z.enum(["tar.gz", "zip"]),
  entry: entryName,
});
const platformPin = z.discriminatedUnion("archive", [barePin, archivePin]);

const identity = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("cosign"),
    certificateIdentity: z.url(),
    oidcIssuer: z.literal("https://token.actions.githubusercontent.com"),
  }),
  z.strictObject({ kind: z.literal("slsa"), sourceUri: z.string(), sourceTag: version }),
  z.strictObject({
    kind: z.literal("github-attestation"),
    repo: z.string(),
    certIdentity: z.url(),
    sourceRef: z.string(),
  }),
]);

const toolFields = z.strictObject({
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  version,
  publishedAt: z.iso.datetime(),
  immutable: z.boolean(),
  identity,
  platforms: z.partialRecord(z.enum(PLATFORM_NAMES), platformPin),
});
const toolPin = toolFields.refine(identityMatches, {
  message: "identity must name this repo, a workflow file and this tag exactly",
});

const pinsFile = z.strictObject({
  schema: z.literal(1),
  tools: z.strictObject({ "osv-scanner": toolPin, betterleaks: toolPin, zizmor: toolPin }),
});

export type Pins = z.infer<typeof pinsFile>;
export type ToolPin = z.infer<typeof toolPin>;
export type PlatformPin = z.infer<typeof platformPin>;

// DESIGN.md §4.7: the signer is pinned to this repo and tag, never a pattern
function identityMatches(pin: z.infer<typeof toolFields>): boolean {
  const tagRef = `refs/tags/${pin.version}`;
  const id = pin.identity;
  switch (id.kind) {
    case "cosign":
      return isWorkflowIdentity(id.certificateIdentity, pin.repo, tagRef);
    case "slsa":
      return id.sourceUri === `github.com/${pin.repo}` && id.sourceTag === pin.version;
    case "github-attestation":
      return (
        id.repo === pin.repo &&
        id.sourceRef === tagRef &&
        isWorkflowIdentity(id.certIdentity, pin.repo, tagRef)
      );
  }
}

function isWorkflowIdentity(value: string, repo: string, tagRef: string): boolean {
  const prefix = `https://github.com/${repo}/.github/workflows/`;
  const suffix = `@${tagRef}`;
  if (!value.startsWith(prefix) || !value.endsWith(suffix)) return false;
  return /^[A-Za-z0-9_-]+\.ya?ml$/.test(value.slice(prefix.length, value.length - suffix.length));
}

export type PinsResult = { ok: true; pins: Pins } | { ok: false; message: string };

export function parsePins(value: unknown): PinsResult {
  const parsed = pinsFile.safeParse(value);
  if (parsed.success) return { ok: true, pins: parsed.data };
  return { ok: false, message: z.prettifyError(parsed.error) };
}

// pins.json is reviewed code, so a broken file is a bug and throws
export async function loadPins(
  path: URL = new URL("../pins.json", import.meta.url),
): Promise<Pins> {
  const result = parsePins(JSON.parse(await readFile(path, "utf8")));
  if (!result.ok) throw new Error(`pins.json is invalid: ${result.message}`);
  return result.pins;
}

export function platformPinFor(
  pins: Pins,
  tool: ToolName,
  platform: PlatformName | null,
): PlatformPin | undefined {
  return platform === null ? undefined : pins.tools[tool].platforms[platform];
}

export function releaseAssetUrl(tool: ToolPin, pin: PlatformPin): string {
  return `https://github.com/${tool.repo}/releases/download/${tool.version}/${pin.asset}`;
}
