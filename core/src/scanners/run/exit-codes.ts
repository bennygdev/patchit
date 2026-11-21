import type { Ran } from "./launch.ts";
import type { RunResult } from "./process.ts";

// DESIGN.md §5.5 to §5.7: each scanner's exit-code table
export type ZizmorSeverity = "informational" | "low" | "medium" | "high";

export type RunFailure =
  | "timed_out"
  | "output_too_large"
  | "killed"
  | "exit_code"
  | "patchit_bug"
  | "offline_db_missing"
  | "no_report";

export type ExitOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "findings"; readonly highest: ZizmorSeverity | null }
  | { readonly kind: "not_checked"; readonly reason: string }
  | {
      readonly kind: "failed";
      readonly failure: RunFailure;
      readonly message: string;
      // Betterleaks exit 1: findings in a report it did write are kept, and the lane is partial.
      readonly keepReport: boolean;
    };

// The readers pass this as --exit-code, so leaks and errors get different codes.
export const BETTERLEAKS_LEAKS_EXIT = 3;

const OK: ExitOutcome = { kind: "ok" };
const FINDINGS: ExitOutcome = { kind: "findings", highest: null };
const OFFLINE_DB_MISSING = "no offline version of the osv database";
const ZIZMOR_SEVERITY: Readonly<Record<number, ZizmorSeverity>> = {
  11: "informational",
  12: "low",
  13: "medium",
  14: "high",
};

const failed = (failure: RunFailure, message: string, keepReport = false): ExitOutcome => ({
  kind: "failed",
  failure,
  message,
  keepReport,
});

const exitFailure = (tool: string, code: number | null) =>
  failed("exit_code", `${tool} failed (exit code ${code ?? "none"})`);

const patchitBug = (tool: string, code: number) =>
  failed(
    "patchit_bug",
    `${tool} rejected its options (exit code ${code}): a patchit bug, please report it`,
  );

// A kill on Windows exits 1, which means findings to OSV-Scanner, so these flags come first.
function interrupted(result: RunResult, tool: string): ExitOutcome | null {
  if (result.timedOut) return failed("timed_out", `${tool} timed out`);
  if (result.capExceeded) return failed("output_too_large", "output too large");
  if (result.signal !== null) return failed("killed", `${tool} was stopped by ${result.signal}`);
  if (result.exitCode === null) return failed("killed", `${tool} didn't exit`);
  return null;
}

export function classifyOsv(ran: Ran): ExitOutcome {
  const tool = "OSV-Scanner";
  const stop = interrupted(ran.result, tool);
  if (stop !== null) return stop;
  const code = ran.result.exitCode;
  if (code === 0) return OK;
  if (code === 1) return FINDINGS;
  if (code === 128) return { kind: "not_checked", reason: "no lockfiles or manifests found" };
  if (code === 127 && stderrIncludes(ran.result.stderr, OFFLINE_DB_MISSING)) {
    return failed("offline_db_missing", "offline database missing");
  }
  return exitFailure(tool, code);
}

export function classifyBetterleaks(ran: Ran): ExitOutcome {
  const tool = "Betterleaks";
  const stop = interrupted(ran.result, tool);
  if (stop !== null) return stop;
  const report = ran.report?.state ?? "missing";
  if (report === "too_large") return failed("output_too_large", "output too large");
  const code = ran.result.exitCode;
  if (code === 0 || code === BETTERLEAKS_LEAKS_EXIT) {
    if (report !== "read") return failed("no_report", `${tool} finished without a readable report`);
    return code === 0 ? OK : FINDINGS;
  }
  if (code === 1) return failed("exit_code", `${tool} failed (exit code 1)`, report === "read");
  if (code === 126) return patchitBug(tool, code);
  return exitFailure(tool, code);
}

export function classifyZizmor(ran: Ran): ExitOutcome {
  const tool = "zizmor";
  const stop = interrupted(ran.result, tool);
  if (stop !== null) return stop;
  const code = ran.result.exitCode;
  if (code === 0) return OK;
  const highest = code === null ? undefined : ZIZMOR_SEVERITY[code];
  if (highest !== undefined) return { kind: "findings", highest };
  if (code === 3) {
    return { kind: "not_checked", reason: "no workflows, actions, Dependabot or pre-commit files" };
  }
  if (code === 2) return patchitBug(tool, code);
  return exitFailure(tool, code);
}

function stderrIncludes(stderr: Uint8Array, phrase: string): boolean {
  return new TextDecoder("utf-8").decode(stderr).toLowerCase().includes(phrase);
}
