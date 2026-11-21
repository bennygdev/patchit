import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { RunLimits } from "../../../src/scanners/run/limits.ts";
import { RUN_DIR_PREFIX } from "../../../src/scanners/run/run-dir.ts";
import type { ScannerBinary } from "../../../src/scanners/run/scanner.ts";

export const FAKE_SCANNER = fileURLToPath(new URL("./fake-scanner.mjs", import.meta.url));

let nodeHash: Promise<string> | undefined;

// The fake scanner runs under this very node binary, so its hash is the pinned one.
export async function nodeBinary(): Promise<ScannerBinary> {
  nodeHash ??= (async () => {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(process.execPath)) hash.update(chunk);
    return hash.digest("hex");
  })();
  return { path: process.execPath, sha256: await nodeHash };
}

export function makeTmpRoot(): string {
  return realpathSync.native(mkdtempSync(join(tmpdir(), "patchit-test-run-")));
}

export function runDirsIn(root: string): string[] {
  return readdirSync(root).filter((name) => name.startsWith(RUN_DIR_PREFIX));
}

export function testLimits(overrides: Partial<RunLimits> = {}): RunLimits {
  return {
    timeoutMs: 30_000,
    stdoutCap: 8 * 1024 * 1024,
    stderrCap: 1024 * 1024,
    reportCap: null,
    ...overrides,
  };
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return typeof error === "object" && error !== null && "code" in error && error.code === "EPERM";
  }
}

export async function waitUntil(check: () => boolean, ms = 5_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
}

export const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
