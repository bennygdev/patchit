import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createNet } from "../../core/src/net/client.ts";
import { installScanner } from "../../core/src/scanners/install/install.ts";
import { loadPins, TOOL_NAMES } from "../../core/src/scanners/install/pins.ts";
import { dockerPlatform, localAssetFetch } from "./local-assets.ts";

// Replaced by the build with the package's version, for the download's User-Agent
declare const PATCHIT_PACKAGE_VERSION: string;

const USAGE =
  "Usage: install-scanners --arch <amd64|arm64> --pins <pins.json> --out <dir> [--assets <dir>]";

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

function readArgs(): Partial<Record<"arch" | "pins" | "out" | "assets", string>> | null {
  try {
    const option = { type: "string" } as const;
    const { values } = parseArgs({
      options: { arch: option, pins: option, out: option, assets: option },
      strict: true,
      allowPositionals: false,
    });
    return values;
  } catch {
    return null;
  }
}

// DESIGN.md §4.5, §18.4: the image's scanners go through the same download, hash and extraction
async function main(): Promise<number> {
  const args = readArgs();
  const platform = dockerPlatform(args?.arch ?? "");
  if (args === null || platform === null || args.pins === undefined || args.out === undefined) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const pins = await loadPins(pathToFileURL(path.resolve(args.pins)));
  const net = createNet({ version: PATCHIT_PACKAGE_VERSION, fetch: globalThis.fetch });
  const download = net.forPurpose("scanner-download");
  const fetch =
    args.assets === undefined
      ? download
      : localAssetFetch(path.resolve(args.assets), download, write);
  const downloadsDir = await mkdtemp(path.join(os.tmpdir(), "patchit-docker-"));
  let failed = false;
  try {
    for (const tool of TOOL_NAMES) {
      const { version } = pins.tools[tool];
      const installed = await installScanner({
        fetch,
        pins,
        tool,
        platform,
        scannersDir: path.resolve(args.out),
        downloadsDir,
      });
      const outcome = installed.ok
        ? "SHA-256 matches its pin."
        : `failed (${installed.code}): ${installed.message}`;
      write(`${tool} ${version} for ${platform}: ${outcome}`);
      failed ||= !installed.ok;
    }
  } finally {
    await rm(downloadsDir, { recursive: true, force: true });
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
