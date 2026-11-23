import type { Lane } from "../api/common.ts";
import type { AdvisoryRecord } from "../api/finding-detail.ts";
import type { BetterleaksLane } from "../scanners/betterleaks/outcome.ts";
import type { MirrorSource } from "../scanners/git/clone.ts";
import type { OsvLaneResult } from "../scanners/osv/lane.ts";
import type { AdvisoryRanges } from "../scanners/osv/versions.ts";
import type { RunnerDeps } from "../scanners/run/launch.ts";
import { DEFAULT_SKIP_LIST } from "../source/paths/skip-list.ts";
import type { ScanRoot } from "../source/scan-root.ts";
import type { LaneBoard, LaneOutcome } from "./lane-status.ts";
import { type OsvRun, runOsvWithPolicy } from "./osv.ts";
import type { ScanDeps, ScanRequest, ScanScanners } from "./types.ts";
import { zizmorOutcome } from "./zizmor.ts";

export const NOT_ASKED = "history not asked for";
export const NO_UPLOAD_HISTORY = "an uploaded folder has no git history to scan";
const UNEXPECTED =
  "patchit hit an unexpected error in this lane. Try again, and report it if it keeps happening.";

export type LaneContext = {
  request: ScanRequest;
  deps: ScanDeps;
  scanners: ScanScanners;
  root: ScanRoot;
  board: LaneBoard;
  runner: RunnerDeps;
  githubToken: string | null;
};

export type LaneResults = {
  outcomes: Map<Lane, LaneOutcome>;
  advisories: Record<string, AdvisoryRecord>;
  ranges: Record<string, AdvisoryRanges[]>;
  commitDates: Map<string, string>;
  notes: string[];
  osv: OsvRun | null;
};

type Ran = { outcome: LaneOutcome; notes: string[] };

function osvOutcome(result: OsvLaneResult): LaneOutcome {
  switch (result.state) {
    case "done":
      return {
        state: "done",
        findings: result.findings,
        partial: result.partial,
        notParsed: result.notParsed,
        notParsedUnnamed: 0,
      };
    case "not_checked":
      return { ...result, notParsedUnnamed: 0 };
    case "failed":
      return {
        state: "failed",
        message: result.message,
        action: result.action,
        partial: false,
        findings: [],
      };
    case "cancelled":
      return result;
  }
}

function betterleaksOutcome(lane: BetterleaksLane, dates: Map<string, string>): Ran {
  if (lane.state === "cancelled") return { outcome: lane, notes: [] };
  if (lane.state === "not_checked") {
    const outcome = { ...lane, notParsed: [], notParsedUnnamed: 0, nothingToScan: false };
    return { outcome, notes: [] };
  }
  for (const [commit, at] of Object.entries(lane.commitDates)) dates.set(commit, at);
  if (lane.state === "done") {
    const outcome = {
      state: "done" as const,
      findings: lane.findings,
      partial: false,
      notParsed: [],
      notParsedUnnamed: 0,
    };
    return { outcome, notes: lane.notes };
  }
  const { message, action, partial, findings } = lane;
  return { outcome: { state: "failed", message, action, partial, findings }, notes: lane.notes };
}

// DESIGN.md §5.8: a lane that throws is a failed lane, so the others' findings still count
async function track(board: LaneBoard, lane: Lane, work: () => Promise<Ran>): Promise<Ran> {
  board.start(lane);
  let ran: Ran;
  try {
    ran = await work();
  } catch {
    ran = {
      outcome: {
        state: "failed",
        message: UNEXPECTED,
        action: "retry",
        partial: false,
        findings: [],
      },
      notes: [],
    };
  }
  board.finish(lane, ran.outcome);
  return ran;
}

function historySource(ctx: LaneContext): MirrorSource | string {
  const { request, root } = ctx;
  if (!request.history) return NOT_ASKED;
  if (request.source.kind === "github") {
    const { owner, name } = request.source;
    return { kind: "github", owner, repo: name, token: ctx.githubToken };
  }
  if (request.source.kind === "upload") return NO_UPLOAD_HISTORY;
  // DESIGN.md §6.6: the real path, which the clone reads with git, never a working tree
  return { kind: "local", folder: root.path };
}

// DESIGN.md §8 step 5: osv, betterleaks and zizmor in parallel; history after, when asked
export async function runLanes(ctx: LaneContext): Promise<LaneResults> {
  const { deps, scanners, root, board, runner } = ctx;
  const common = {
    pins: deps.pins,
    platform: deps.platform,
    scannersDir: deps.scannersDir,
    signal: deps.signal,
    runner,
    hostPlatform: deps.hostPlatform,
  };
  const commitDates = new Map<string, string>();
  const results: LaneResults = {
    outcomes: new Map(),
    advisories: {},
    ranges: {},
    commitDates,
    notes: [],
    osv: null,
  };

  const source = historySource(ctx);
  if (typeof source === "string") {
    const outcome: LaneOutcome = {
      state: "not_checked",
      reason: source,
      notParsed: [],
      notParsedUnnamed: 0,
      nothingToScan: false,
    };
    board.finish("betterleaks-history", outcome);
    results.outcomes.set("betterleaks-history", outcome);
  }

  const osv = track(board, "osv", async () => {
    const base = {
      pins: deps.pins,
      platform: deps.platform,
      scannersDir: deps.scannersDir,
      osvCacheDir: deps.osvCacheDir,
      scanRoot: root.path,
      // DESIGN.md §6.3: a local folder's skip list; uploads never had those folders
      excludeDirs: root.kind === "local" ? DEFAULT_SKIP_LIST : [],
      signal: deps.signal,
    };
    const laneDeps = { runner, platform: deps.hostPlatform };
    const run = await runOsvWithPolicy(base, ctx.request.osv, scanners.osv, laneDeps, deps.now);
    results.osv = run;
    if (run.result.state === "done") {
      results.advisories = run.result.advisories;
      results.ranges = run.result.ranges;
      return { outcome: osvOutcome(run.result), notes: run.result.notes };
    }
    return { outcome: osvOutcome(run.result), notes: [] };
  });

  const tree = track(board, "betterleaks", async () => {
    const target = root.betterleaksPath;
    if (target === null) {
      const message = root.betterleaksProblem?.message ?? "Betterleaks had no folder to scan.";
      return {
        outcome: { state: "failed", message, action: null, partial: false, findings: [] },
        notes: [],
      };
    }
    const lane = await scanners.betterleaksTree({
      ...common,
      root: { kind: root.kind, path: root.path, betterleaksPath: target },
      git: deps.git,
    });
    return betterleaksOutcome(lane, commitDates);
  });

  const zizmor = track(board, "zizmor", async () =>
    zizmorOutcome(await scanners.zizmor({ ...common, scanRoot: root.path }), root.path),
  );

  const parallel: [Lane, Ran][] = [
    ["osv", await osv],
    ["betterleaks", await tree],
    ["zizmor", await zizmor],
  ];
  for (const [lane, ran] of parallel) {
    results.outcomes.set(lane, ran.outcome);
    results.notes.push(...ran.notes);
  }
  if (deps.signal?.aborted || typeof source === "string") return results;
  const history = await track(board, "betterleaks-history", async () =>
    betterleaksOutcome(
      await scanners.betterleaksHistory({ ...common, source, git: deps.git }),
      commitDates,
    ),
  );
  results.outcomes.set("betterleaks-history", history.outcome);
  results.notes.push(...history.notes);
  return results;
}
