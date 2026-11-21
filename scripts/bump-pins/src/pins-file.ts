import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  type Pins,
  PLATFORM_NAMES,
  type PlatformPin,
  parsePins,
  TOOL_NAMES,
  type ToolPin,
} from "@patchit/core/scanners/install/pins";
import { errored, type Outcome, ok, refused } from "./checks.ts";

export async function readPins(path: string): Promise<Outcome<Pins>> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return errored("pins-file", `Couldn't read ${path}.`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return refused("pins-file", `${path} isn't valid JSON.`);
  }
  const parsed = parsePins(json);
  return parsed.ok
    ? ok(parsed.pins)
    : refused("pins-file", `${path} is invalid: ${parsed.message}`);
}

function identityFields(identity: ToolPin["identity"]): ToolPin["identity"] {
  switch (identity.kind) {
    case "cosign":
      return {
        kind: identity.kind,
        certificateIdentity: identity.certificateIdentity,
        oidcIssuer: identity.oidcIssuer,
      };
    case "slsa":
      return { kind: identity.kind, sourceUri: identity.sourceUri, sourceTag: identity.sourceTag };
    case "github-attestation":
      return {
        kind: identity.kind,
        repo: identity.repo,
        certIdentity: identity.certIdentity,
        sourceRef: identity.sourceRef,
      };
  }
}

function platformFields(pin: PlatformPin): PlatformPin {
  const common = { asset: pin.asset, size: pin.size, sha256: pin.sha256 };
  return pin.archive === "none"
    ? { ...common, archive: pin.archive, entry: null, binarySha256: pin.binarySha256 }
    : { ...common, archive: pin.archive, entry: pin.entry, binarySha256: pin.binarySha256 };
}

// One fixed key order, so a bump's diff shows only what changed
export function serializePins(pins: Pins): string {
  const tools: Record<string, unknown> = {};
  for (const tool of TOOL_NAMES) {
    const pin = pins.tools[tool];
    const platforms: Record<string, PlatformPin> = {};
    for (const name of PLATFORM_NAMES) {
      const platform = pin.platforms[name];
      if (platform !== undefined) platforms[name] = platformFields(platform);
    }
    tools[tool] = {
      repo: pin.repo,
      version: pin.version,
      publishedAt: pin.publishedAt,
      immutable: pin.immutable,
      identity: identityFields(pin.identity),
      platforms,
    };
  }
  return `${JSON.stringify({ schema: pins.schema, tools }, null, 2)}\n`;
}

// Validated against core's schema before anything is written; never committed by this tool
export async function writePins(path: string, pins: Pins): Promise<Outcome<void>> {
  const text = serializePins(pins);
  const checked = parsePins(JSON.parse(text));
  if (!checked.ok) return refused("pins-file", `The new pins fail the schema: ${checked.message}`);
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, text, { flag: "wx" });
    await rename(temp, path);
  } catch {
    await rm(temp, { force: true });
    return errored("pins-file", `Couldn't write ${path}.`);
  }
  return ok(undefined);
}
