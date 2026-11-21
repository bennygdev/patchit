import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import { binaryPath } from "./cache.ts";
import { type Pins, type PlatformName, platformPinFor, type ToolName } from "./pins.ts";
import { platformLabel } from "./platform.ts";

export type BinaryCheck =
  | { state: "ok"; path: string }
  | { state: "not_available" | "not_installed" | "changed"; message: string };

export type VerifyRequest = {
  pins: Pins;
  tool: ToolName;
  platform: PlatformName | null;
  scannersDir: string;
};

const CHANGED = "Scanner file changed since install. Reinstall scanners to fix it.";

// DESIGN.md §4.5: before every spawn, hash the binary against pins.json, never against the cache.
// A mismatch is reported, never repaired here: Reinstall deletes and downloads again.
export async function verifyInstalled(req: VerifyRequest): Promise<BinaryCheck> {
  const pin = platformPinFor(req.pins, req.tool, req.platform);
  if (pin === undefined || req.platform === null) {
    return { state: "not_available", message: notAvailableMessage(req.tool, req.platform) };
  }
  const version = req.pins.tools[req.tool].version;
  const path = binaryPath(req.scannersDir, req.tool, version, req.platform);
  const stats = await lstat(path).catch((error: unknown) => errorCode(error));
  if (stats === "ENOENT" || stats === "ENOTDIR") {
    return { state: "not_installed", message: `${req.tool} ${version} isn't downloaded yet.` };
  }
  if (typeof stats === "string" || !stats.isFile()) return { state: "changed", message: CHANGED };
  const digest = await sha256File(path).catch(() => null);
  if (digest !== pin.binarySha256) return { state: "changed", message: CHANGED };
  return { state: "ok", path };
}

export function notAvailableMessage(tool: ToolName, platform: PlatformName | null): string {
  if (platform === null) return "No build for this platform.";
  return `No ${tool} build for ${platformLabel(platform)}.`;
}

export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error && typeof error.code === "string"
    ? error.code
    : "EUNKNOWN";
}
