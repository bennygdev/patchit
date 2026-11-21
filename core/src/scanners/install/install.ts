import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { binaryFileName, installDir, placeBinary, removeTool } from "./cache.ts";
import { downloadVerified } from "./download.ts";
import { extractTarGzEntry } from "./extract-tar.ts";
import { extractZipEntry } from "./extract-zip.ts";
import { type Extracted, type Failure, fail } from "./failure.ts";
import {
  type Pins,
  type PlatformName,
  type PlatformPin,
  platformPinFor,
  releaseAssetUrl,
  type ToolName,
} from "./pins.ts";
import { notAvailableMessage, verifyInstalled } from "./verify.ts";

// DESIGN.md §4.4: the uncompressed cap is 4 × the asset size, at most 512 MiB
export const UNCOMPRESSED_FACTOR = 4;
export const UNCOMPRESSED_MAX = 512 * 1024 * 1024;

export type InstallRequest = {
  fetch: typeof fetch;
  pins: Pins;
  tool: ToolName;
  platform: PlatformName | null;
  scannersDir: string;
  downloadsDir: string;
  reinstall?: boolean;
  timeoutMs?: number;
};

export type Installed = { ok: true; path: string; alreadyInstalled: boolean };

// DESIGN.md §4.3: download, check the SHA-256 before parsing anything, extract, check, install
export async function installScanner(req: InstallRequest): Promise<Installed | Failure> {
  const pin = platformPinFor(req.pins, req.tool, req.platform);
  if (pin === undefined || req.platform === null) {
    return fail("not_available", notAvailableMessage(req.tool, req.platform));
  }
  if (req.reinstall === true) {
    const removed = await removeTool(req.scannersDir, req.tool);
    if (!removed.ok) return removed;
  }
  const current = await verifyInstalled(req);
  if (current.state === "ok") return { ok: true, path: current.path, alreadyInstalled: true };
  if (current.state !== "not_installed") return fail("changed", current.message);

  const toolPin = req.pins.tools[req.tool];
  const temp = join(req.downloadsDir, `${req.tool}-${randomUUID()}.part`);
  try {
    await mkdir(req.downloadsDir, { recursive: true, mode: 0o700 });
    const downloaded = await downloadVerified({
      fetch: req.fetch,
      url: releaseAssetUrl(toolPin, pin),
      size: pin.size,
      sha256: pin.sha256,
      dest: temp,
      ...(req.timeoutMs === undefined ? {} : { timeoutMs: req.timeoutMs }),
    });
    if (!downloaded.ok) return downloaded;
    const extracted = await extractBinary(await readFile(temp), pin);
    if (!extracted.ok) return extracted;
    if (createHash("sha256").update(extracted.bytes).digest("hex") !== pin.binarySha256) {
      return fail("binary_mismatch", "The unpacked scanner doesn't match its pinned SHA-256.");
    }
    const dir = installDir(req.scannersDir, req.tool, toolPin.version, req.platform);
    const placed = await placeBinary(dir, binaryFileName(req.tool, req.platform), extracted.bytes);
    return placed.ok ? { ok: true, path: placed.path, alreadyInstalled: false } : placed;
  } catch {
    return fail("io", "Couldn't read or write scanner files. Check the data folder is writable.");
  } finally {
    await rm(temp, { force: true });
  }
}

function extractBinary(archive: Buffer, pin: PlatformPin): Promise<Extracted> | Extracted {
  const cap = Math.min(UNCOMPRESSED_FACTOR * pin.size, UNCOMPRESSED_MAX);
  switch (pin.archive) {
    case "none":
      return { ok: true, bytes: archive };
    case "tar.gz":
      return extractTarGzEntry(archive, pin.entry, cap);
    case "zip":
      return extractZipEntry(archive, pin.entry, cap);
  }
}
