import { writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type { AdvisoryRecord } from "../../api/finding-detail.ts";
import type { ReportedFinding } from "../../findings/schema.ts";
import { type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { verifyInstalled } from "../install/verify.ts";
import { classifyOsv } from "../run/exit-codes.ts";
import type { Ran, RunnerDeps } from "../run/launch.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner, type ScannerRun } from "../run/scanner.ts";
import { configPathIn, OSV_CONFIG, type OsvMode, osvArgs } from "./args.ts";
import { mapReport } from "./map.ts";
import { osvReport } from "./report-schema.ts";
import { decodeStderr, notParsedPaths, readExit127 } from "./stderr.ts";
import type { AdvisoryRanges } from "./versions.ts";

export type OsvLaneRequest = {
  pins: Pins;
  platform: PlatformName | null;
  scannersDir: string;
  // <cache>/osv, the offline databases (DESIGN.md §5.2, §12.2)
  osvCacheDir: string;
  scanRoot: string;
  mode: OsvMode;
  excludeDirs?: readonly string[];
  signal?: AbortSignal;
};

export type OsvLaneDeps = {
  run?: typeof runScanner;
  runner?: RunnerDeps;
  platform?: NodeJS.Platform;
};

export type OsvAction = "retry" | "reinstall" | "download_offline" | "switch_online";

export type OsvFailure =
  | "not_installed"
  | "changed"
  | "start_failed"
  | "timed_out"
  | "output_too_large"
  | "killed"
  | "exit_code"
  | "offline_db_missing"
  | "download_failed"
  | "network"
  | "bad_output";

export type OsvLaneResult =
  | {
      state: "done";
      findings: ReportedFinding[];
      advisories: Record<string, AdvisoryRecord>;
      ranges: Record<string, AdvisoryRanges[]>;
      // Lockfiles found but not read; their packages weren't checked, so the lane is partial
      notParsed: string[];
      partial: boolean;
      notes: string[];
    }
  | { state: "not_checked"; reason: string; notParsed: string[]; nothingToScan: boolean }
  | {
      state: "failed";
      failure: OsvFailure;
      message: string;
      action: OsvAction | null;
      ecosystems: string[];
    }
  | { state: "cancelled" };

type Failed = Extract<OsvLaneResult, { state: "failed" }>;

const failed = (
  failure: OsvFailure,
  message: string,
  action: OsvAction | null,
  ecosystems: string[] = [],
): Failed => ({ state: "failed", failure, message, action, ecosystems });

// DESIGN.md §5.5, §5.8: one OSV-Scanner run over the scan root, as a typed lane result
export async function runOsvLane(
  request: OsvLaneRequest,
  deps: OsvLaneDeps = {},
): Promise<OsvLaneResult> {
  if (!isAbsolute(request.osvCacheDir)) throw new Error("osvCacheDir must be absolute");
  if (request.signal?.aborted) return { state: "cancelled" };
  const tool = "osv-scanner";
  const { pins, platform: host, scannersDir } = request;
  const installed = await verifyInstalled({ pins, tool, platform: host, scannersDir });
  const pin = platformPinFor(pins, tool, host);
  if (installed.state === "not_available") {
    return { state: "not_checked", reason: installed.message, notParsed: [], nothingToScan: false };
  }
  if (installed.state !== "ok") return failed(installed.state, installed.message, "reinstall");
  if (pin === undefined) throw new Error("verified without a pin");
  // The real path, so the root matches the absolute paths OSV-Scanner prints
  const scanRoot = await realpath(request.scanRoot).catch(() => null);
  if (scanRoot === null)
    return failed("start_failed", "The folder to scan can't be read.", "retry");

  const download = request.mode.kind === "offline" && request.mode.download;
  const input = { scanRoot, mode: request.mode, excludeDirs: request.excludeDirs ?? [] };
  let run: ScannerRun;
  try {
    run = await (deps.run ?? runScanner)(
      {
        binary: { path: installed.path, sha256: pin.binarySha256 },
        tool: { tool, osvCacheDir: request.osvCacheDir },
        args: (dirs) => {
          const configPath = configPathIn(dirs);
          writeFileSync(configPath, OSV_CONFIG, { flag: "wx", mode: 0o600 });
          return osvArgs(input, configPath);
        },
        limits: RUN_LIMITS[download ? "osv-scan-download" : "osv-scan"],
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      },
      deps.runner,
    );
  } catch {
    return failed("start_failed", "Couldn't write OSV-Scanner's config for the run.", "retry");
  }
  if (run.kind === "cancelled") return { state: "cancelled" };
  if (run.kind === "refused") return failed("changed", run.message, "reinstall");
  if (run.kind === "start_failed") return failed("start_failed", run.message, "retry");
  const platform = deps.platform ?? process.platform;
  return readRun(run, scanRoot, platform, {
    name: tool,
    version: request.pins.tools[tool].version,
  });
}

const OUTCOMES_127 = new Set(["offline_db_missing", "exit_code"]);

// Exported for tests: the classified exit, then stdout and stderr as DESIGN.md §5.5 reads them
export function readRun(
  ran: Ran,
  scanRoot: string,
  platform: NodeJS.Platform,
  scanner: { name: string; version: string },
): OsvLaneResult {
  const outcome = classifyOsv(ran);
  const stderr = decodeStderr(ran.result.stderr);
  const notParsed = notParsedPaths(stderr, scanRoot, platform);
  switch (outcome.kind) {
    case "not_checked":
      return {
        state: "not_checked",
        reason: notParsed.length > 0 ? "no lockfile or manifest could be read" : outcome.reason,
        notParsed,
        // Exit 128 with nothing unread: the repository has no lockfiles (DESIGN.md §3.7)
        nothingToScan: notParsed.length === 0,
      };
    case "failed":
      return ran.result.exitCode === 127 && OUTCOMES_127.has(outcome.failure)
        ? exit127(stderr)
        : failed(
            outcome.failure === "patchit_bug" || outcome.failure === "no_report"
              ? "exit_code"
              : outcome.failure,
            outcome.message,
            "retry",
          );
    case "ok":
    case "findings":
      break;
  }
  const parsed = parseJson(ran.result.stdout);
  if (parsed === null) return failed("bad_output", "OSV-Scanner's output didn't parse.", "retry");
  const mapped = mapReport(parsed, { scanRoot, platform, scanner });
  return { state: "done", ...mapped, notParsed, partial: notParsed.length > 0 };
}

function exit127(stderr: string): Failed {
  const read = readExit127(stderr);
  switch (read.kind) {
    case "offline_db_missing":
      return failed(
        "offline_db_missing",
        `offline database missing for ${read.ecosystems.join(", ")}`,
        "download_offline",
        read.ecosystems,
      );
    case "download_failed":
      return failed(
        "download_failed",
        `Couldn't download the offline database for ${read.ecosystems.join(", ")}.`,
        "retry",
        read.ecosystems,
      );
    case "network":
      return failed("network", "Couldn't reach OSV.dev. Check the network and try again.", "retry");
    case "other":
      return failed("exit_code", "OSV-Scanner failed (exit code 127)", "retry");
  }
}

function parseJson(stdout: Uint8Array) {
  try {
    const parsed = osvReport.safeParse(JSON.parse(new TextDecoder("utf-8").decode(stdout)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
