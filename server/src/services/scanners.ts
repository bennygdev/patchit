import { lstat } from "node:fs/promises";
import { binaryPath } from "@patchit/core/scanners/install/cache";
import { type ScannerHealth, scannerDoctor } from "@patchit/core/scanners/install/doctor";
import { installScanner } from "@patchit/core/scanners/install/install";
import {
  type Pins,
  type PlatformName,
  platformPinFor,
  TOOL_NAMES,
  type ToolName,
} from "@patchit/core/scanners/install/pins";
import { type HostInfo, platformName } from "@patchit/core/scanners/install/platform";

export type ScannerService = {
  readonly pins: Pins;
  readonly platform: PlatformName | null;
  readonly scannersDir: string;
  // npx downloads into the cache; Docker's scanners are fixed in the image (DESIGN.md §2.2)
  readonly installable: boolean;
  doctor(): Promise<{ platform: string; scanners: ScannerHealth[] }>;
  // Before a scan: downloads only the scanners whose binary is missing
  ensureInstalled(): Promise<void>;
  // Starts in the background; false when an install is already running
  install(reinstall: boolean): boolean;
  settled(): Promise<void>;
};

export type ScannerOptions = {
  readonly pins: Pins;
  readonly host: HostInfo;
  readonly scannersDir: string;
  readonly downloadsDir: string;
  readonly installable: boolean;
  // Bound to the scanner-download purpose (DESIGN.md §17.2)
  readonly fetch: typeof fetch;
  readonly log: (line: string) => void;
};

export function createScannerService(options: ScannerOptions): ScannerService {
  const platform = platformName(options.host);
  const installing = new Set<ToolName>();
  const lastErrors = new Map<ToolName, string>();
  let running: Promise<void> | null = null;

  const missing = async (tool: ToolName): Promise<boolean> => {
    if (platform === null || platformPinFor(options.pins, tool, platform) === undefined) {
      return false;
    }
    const version = options.pins.tools[tool].version;
    const path = binaryPath(options.scannersDir, tool, version, platform);
    return lstat(path).then(
      () => false,
      () => true,
    );
  };

  const installOne = async (tool: ToolName, reinstall: boolean): Promise<void> => {
    installing.add(tool);
    try {
      const done = await installScanner({
        fetch: options.fetch,
        pins: options.pins,
        tool,
        platform,
        scannersDir: options.scannersDir,
        downloadsDir: options.downloadsDir,
        reinstall,
      });
      if (done.ok) lastErrors.delete(tool);
      else {
        lastErrors.set(tool, done.message);
        options.log(`Installing ${tool} failed: ${done.message}`);
      }
    } catch (error) {
      lastErrors.set(tool, "The install stopped unexpectedly. Try again.");
      options.log(`Installing ${tool} stopped: ${error instanceof Error ? error.name : "error"}`);
    } finally {
      installing.delete(tool);
    }
  };

  // One install run at a time, tool by tool, so two never write one cache folder
  const run = (tools: readonly ToolName[], reinstall: boolean): Promise<void> => {
    running ??= (async () => {
      for (const tool of tools) await installOne(tool, reinstall);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  return {
    pins: options.pins,
    platform,
    scannersDir: options.scannersDir,
    installable: options.installable,
    doctor: () =>
      scannerDoctor({
        pins: options.pins,
        host: options.host,
        scannersDir: options.scannersDir,
        activity: { installing, lastErrors },
      }),
    async ensureInstalled() {
      if (!options.installable) return;
      if (running !== null) await running;
      const wanted: ToolName[] = [];
      for (const tool of TOOL_NAMES) if (await missing(tool)) wanted.push(tool);
      if (wanted.length > 0) await run(wanted, false);
    },
    install(reinstall) {
      if (running !== null) return false;
      void run(TOOL_NAMES, reinstall);
      return true;
    },
    settled: async () => {
      await running;
    },
  };
}
