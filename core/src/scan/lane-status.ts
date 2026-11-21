import { type Lane, lane as laneSchema, type ScannerTool } from "../api/common.ts";
import type { LaneAction, LaneStatus } from "../api/scans.ts";
import type { LaneStates } from "../findings/lifecycle.ts";
import type { ReportedFinding } from "../findings/schema.ts";
import type { Pins } from "../scanners/install/pins.ts";
import { type ScrubContext, scrubMessage } from "./scrub.ts";
import type { PipelineEvent } from "./types.ts";

export const MAX_NOT_PARSED = 200;
export const REASON_MAX = 300;
export const MESSAGE_MAX = 500;
export const CANCELLED_REASON = "the scan was cancelled";

// What every lane ends in, whatever its scanner (DESIGN.md §5.8). A failed lane may still
// carry findings (Betterleaks exit 1 with a report): they're stored, and its count is hidden
export type LaneOutcome =
  | {
      state: "done";
      findings: ReportedFinding[];
      partial: boolean;
      notParsed: string[];
      notParsedUnnamed: number;
    }
  | {
      state: "not_checked";
      reason: string;
      notParsed: string[];
      notParsedUnnamed: number;
      // The scanner ran and found nothing it scans (no lockfiles, no workflows)
      nothingToScan: boolean;
    }
  | {
      state: "failed";
      message: string;
      action: LaneAction | null;
      partial: boolean;
      findings: ReportedFinding[];
    }
  | { state: "cancelled" };

const SCANNER: Readonly<Record<Lane, ScannerTool>> = {
  osv: "osv-scanner",
  betterleaks: "betterleaks",
  "betterleaks-history": "betterleaks",
  zizmor: "zizmor",
};

export const LANES: readonly Lane[] = laneSchema.options;

export type LaneBoard = {
  start(lane: Lane): void;
  finish(lane: Lane, outcome: LaneOutcome): void;
  // Every lane that hasn't finished ends as not checked, for a cancelled scan
  cancelRest(): void;
  statuses(): LaneStatus[];
  states(): LaneStates;
};

// Repository paths only: an absolute or oversized one is never listed
function listable(paths: readonly string[]): string[] {
  const ok = paths.filter((p) => p.length > 0 && p.length <= 1024 && !/^([A-Za-z]:|[\\/])/.test(p));
  return [...new Set(ok)].slice(0, MAX_NOT_PARSED);
}

export function createLaneBoard(
  pins: Pins,
  now: () => number,
  emit: (event: PipelineEvent) => void,
  scrub: ScrubContext,
): LaneBoard {
  const at = () => new Date(now()).toISOString();
  const board = new Map<Lane, LaneStatus>();
  const nothingToScan = new Set<Lane>();
  const send = (status: LaneStatus) => {
    board.set(status.lane, status);
    emit({ event: "lane.status", data: status });
  };
  for (const lane of LANES) {
    const scanner = SCANNER[lane];
    send({
      lane,
      scanner,
      version: pins.tools[scanner].version.replace(/^v/, ""),
      state: "queued",
      findings: null,
      partial: false,
      reason: null,
      error: null,
      notParsed: [],
      notParsedUnnamed: 0,
      startedAt: null,
      finishedAt: null,
    });
  }
  const current = (lane: Lane): LaneStatus => {
    const status = board.get(lane);
    if (status === undefined) throw new Error(`unknown lane ${lane}`);
    return status;
  };
  const ended = (lane: Lane) => ["done", "failed", "not_checked"].includes(current(lane).state);

  const finish = (lane: Lane, outcome: LaneOutcome) => {
    const base = { ...current(lane), finishedAt: at() };
    switch (outcome.state) {
      case "done":
        send({
          ...base,
          state: "done",
          findings: outcome.findings.length,
          partial: outcome.partial,
          notParsed: listable(outcome.notParsed),
          notParsedUnnamed: outcome.notParsedUnnamed,
        });
        return;
      case "not_checked":
      case "cancelled": {
        const reason = outcome.state === "cancelled" ? CANCELLED_REASON : outcome.reason;
        const cancelled = outcome.state === "cancelled";
        if (!cancelled && outcome.nothingToScan) nothingToScan.add(lane);
        send({
          ...base,
          state: "not_checked",
          reason: scrubMessage(reason, scrub, REASON_MAX),
          notParsed: cancelled ? [] : listable(outcome.notParsed),
          notParsedUnnamed: cancelled ? 0 : outcome.notParsedUnnamed,
        });
        return;
      }
      case "failed":
        send({
          ...base,
          state: "failed",
          partial: outcome.partial,
          error: {
            message: scrubMessage(outcome.message, scrub, MESSAGE_MAX),
            action: outcome.action,
          },
        });
    }
  };

  return {
    start: (lane) => send({ ...current(lane), state: "running", startedAt: at() }),
    finish,
    cancelRest() {
      for (const lane of LANES) if (!ended(lane)) finish(lane, { state: "cancelled" });
    },
    statuses: () => LANES.map(current),
    // DESIGN.md §3.7: a lane with nothing to scan finished, so what it found before is gone
    states: () =>
      Object.fromEntries(
        LANES.map((lane) => [lane, nothingToScan.has(lane) ? "done" : current(lane).state]),
      ),
  };
}
