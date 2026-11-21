import { randomUUID } from "node:crypto";
import { chmod, lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { type Failure, fail } from "./failure.ts";
import type { PlatformName, ToolName } from "./pins.ts";

const POSIX = process.platform !== "win32";
// DESIGN.md §4.5: 0555 on POSIX; on Windows chmod only sets the read-only attribute
const BINARY_MODE = POSIX ? 0o555 : 0o444;
const SEALED_DIR_MODE = 0o555;
const PRIVATE_DIR_MODE = 0o700;

export function binaryFileName(tool: ToolName, platform: PlatformName): string {
  return platform.startsWith("win-") ? `${tool}.exe` : tool;
}

// DESIGN.md §4.5: <scanners>/<tool>/<version>/<platform>/<binary name>
export function installDir(
  scannersDir: string,
  tool: ToolName,
  version: string,
  platform: PlatformName,
): string {
  return join(scannersDir, tool, version, platform);
}

export function binaryPath(
  scannersDir: string,
  tool: ToolName,
  version: string,
  platform: PlatformName,
): string {
  return join(installDir(scannersDir, tool, version, platform), binaryFileName(tool, platform));
}

export async function placeBinary(
  dir: string,
  fileName: string,
  bytes: Buffer,
): Promise<{ ok: true; path: string } | Failure> {
  const path = join(dir, fileName);
  const temp = join(dir, `.${fileName}.${randomUUID()}.tmp`);
  try {
    await mkdir(dir, { recursive: true, mode: PRIVATE_DIR_MODE });
    if (POSIX) await chmod(dir, PRIVATE_DIR_MODE);
    const file = await open(temp, "wx", 0o600);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
    await chmod(path, BINARY_MODE);
    if (POSIX) await chmod(dir, SEALED_DIR_MODE);
    return { ok: true, path };
  } catch {
    return fail(
      "io",
      "Couldn't write the scanner into the cache. Check the data folder is writable.",
    );
  } finally {
    await rm(temp, { force: true });
  }
}

// Reinstall: the sealed folders and read-only files are made writable again, then removed
export async function removeTool(
  scannersDir: string,
  tool: ToolName,
): Promise<{ ok: true } | Failure> {
  const root = join(scannersDir, tool);
  try {
    await makeWritable(root);
    await rm(root, { recursive: true, force: true });
    return { ok: true };
  } catch {
    return fail("io", "Couldn't remove the old scanner files. Check the data folder is writable.");
  }
}

async function makeWritable(path: string): Promise<void> {
  const stats = await lstat(path).catch(() => null);
  if (stats === null || stats.isSymbolicLink()) return;
  if (!stats.isDirectory()) {
    await chmod(path, 0o600);
    return;
  }
  await chmod(path, PRIVATE_DIR_MODE);
  for (const name of await readdir(path)) await makeWritable(join(path, name));
}
