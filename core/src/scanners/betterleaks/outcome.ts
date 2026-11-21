import type { LaneAction } from "../../api/scans.ts";
import type { ReportedFinding } from "../../findings/schema.ts";
import { type Pins, type PlatformName, platformPinFor } from "../install/pins.ts";
import { verifyInstalled } from "../install/verify.ts";
import { classifyBetterleaks, type RunFailure } from "../run/exit-codes.ts";
import type { RunnerDeps } from "../run/launch.ts";
import type { runScanner, ScannerBinary, ScannerRun } from "../run/scanner.ts";
import { type BetterleaksHit, parseReport, REPORT_MESSAGES, type ReportProblem } from "./report.ts";

export type BetterleaksRequest = {
  readonly pins: Pins;
  readonly platform: PlatformName | null;
  readonly scannersDir: string;
  readonly signal?: AbortSignal;
  readonly runner?: RunnerDeps;
  readonly hostPlatform?: NodeJS.Platform;
  readonly run?: typeof runScanner;
};

export type BetterleaksFailure =
  | RunFailure
  | ReportProblem
  | "not_installed"
  | "changed"
  | "start_failed"
  | "bad_output"
  | "clone_failed"
  | "invalid_source";

type Results = {
  readonly findings: ReportedFinding[];
  // Commit ID to ISO time, so the pipeline can merge lanes by newest commit (DESIGN.md §3.2)
  readonly commitDates: Record<string, string>;
  readonly notes: string[];
};

// DESIGN.md §5.8. A failed lane may still carry findings: Betterleaks exit 1 with a report
// (partial). A failed lane never makes a finding disappear (§3.7).
export type BetterleaksLane =
  | ({ readonly state: "done" } & Results)
  | { readonly state: "not_checked"; readonly reason: string }
  | ({
      readonly state: "failed";
      readonly failure: BetterleaksFailure;
      readonly message: string;
      readonly action: LaneAction | null;
      readonly partial: boolean;
    } & Results)
  | { readonly state: "cancelled" };

export type FailedLane = Extract<BetterleaksLane, { state: "failed" }>;

export const failedLane = (
  failure: BetterleaksFailure,
  message: string,
  action: LaneAction | null,
): FailedLane => ({
  state: "failed",
  failure,
  message,
  action,
  partial: false,
  findings: [],
  commitDates: {},
  notes: [],
});

export const versionOf = (pins: Pins): string => pins.tools.betterleaks.version.replace(/^v/, "");

// DESIGN.md §4.5: the binary is hashed against pins.json before every run
export async function installedBinary(
  req: BetterleaksRequest,
): Promise<{ ok: true; binary: ScannerBinary } | { ok: false; lane: BetterleaksLane }> {
  const installed = await verifyInstalled({ ...req, tool: "betterleaks" });
  if (installed.state === "not_available") {
    return { ok: false, lane: { state: "not_checked", reason: installed.message } };
  }
  if (installed.state !== "ok") {
    const failure = installed.state === "not_installed" ? "not_installed" : "changed";
    return { ok: false, lane: failedLane(failure, installed.message, "reinstall") };
  }
  const sha256 = platformPinFor(req.pins, "betterleaks", req.platform)?.binarySha256 ?? "";
  return { ok: true, binary: { path: installed.path, sha256 } };
}

const ACTIONS: Readonly<Record<RunFailure, LaneAction | null>> = {
  timed_out: "retry",
  output_too_large: null,
  killed: "retry",
  exit_code: "retry",
  patchit_bug: null,
  offline_db_missing: null,
  no_report: "retry",
};

export type RunRead =
  | {
      readonly ok: true;
      readonly hits: BetterleaksHit[];
      readonly partial: { readonly failure: RunFailure; readonly message: string } | null;
    }
  | { readonly ok: false; readonly lane: BetterleaksLane };

// DESIGN.md §5.6: the exit-code table, then the report with its redaction check
export function readRun(run: ScannerRun): RunRead {
  if (run.kind === "cancelled") return { ok: false, lane: { state: "cancelled" } };
  if (run.kind === "refused") {
    return { ok: false, lane: failedLane("changed", run.message, "reinstall") };
  }
  if (run.kind === "start_failed") {
    return { ok: false, lane: failedLane("start_failed", run.message, "retry") };
  }
  const exit = classifyBetterleaks(run);
  if (exit.kind === "failed" && !exit.keepReport) {
    return { ok: false, lane: failedLane(exit.failure, exit.message, ACTIONS[exit.failure]) };
  }
  if (run.report?.state !== "read") {
    return {
      ok: false,
      lane: failedLane("no_report", "Betterleaks wrote no readable report", "retry"),
    };
  }
  const parsed = parseReport(run.report.bytes);
  if (!parsed.ok) {
    const action = parsed.problem === "redaction_failed" ? null : "retry";
    return { ok: false, lane: failedLane(parsed.problem, REPORT_MESSAGES[parsed.problem], action) };
  }
  if (exit.kind === "failed") {
    return {
      ok: true,
      hits: parsed.hits,
      partial: { failure: exit.failure, message: exit.message },
    };
  }
  // DESIGN.md §5.6: exit 0 must come with [], and exit 3 with at least one result
  if ((exit.kind === "ok") !== (parsed.hits.length === 0)) {
    const message = "Betterleaks' exit code and report disagree";
    return { ok: false, lane: failedLane("bad_output", message, "retry") };
  }
  return { ok: true, hits: parsed.hits, partial: null };
}

export function laneOf(read: Extract<RunRead, { ok: true }>, results: Results): BetterleaksLane {
  if (read.partial === null) return { state: "done", ...results };
  const { failure, message } = read.partial;
  return { state: "failed", failure, message, action: ACTIONS[failure], partial: true, ...results };
}
