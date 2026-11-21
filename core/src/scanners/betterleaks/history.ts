import { type MirrorSource, withMirror } from "../git/clone.ts";
import type { GitBinary } from "../run/git.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner, type ScannerBinary, type ScannerRun } from "../run/scanner.ts";
import { betterleaksArgs } from "./args.ts";
import { betterleaksConfig, writeConfig } from "./config.ts";
import { DROPPED_NOTE } from "./lane.ts";
import { mapHits, type PlacedHit } from "./map.ts";
import {
  type BetterleaksLane,
  type BetterleaksRequest,
  failedLane,
  installedBinary,
  laneOf,
  readRun,
  versionOf,
} from "./outcome.ts";
import { historyPath } from "./paths.ts";

export type HistoryRequest = BetterleaksRequest & {
  readonly source: MirrorSource;
  readonly git: GitBinary | null;
  // Tests point this at a local fake; production always clones from github.com
  readonly githubRemote?: (owner: string, repo: string) => string;
};

export const NO_GIT_REASON = "git isn't installed, so history can't be scanned";

async function scanMirror(
  mirror: string,
  binary: ScannerBinary,
  req: HistoryRequest,
): Promise<BetterleaksLane> {
  const config = betterleaksConfig({ kind: "plain" }, req.hostPlatform ?? process.platform);
  let run: ScannerRun;
  try {
    run = await (req.run ?? runScanner)(
      {
        binary,
        tool: { tool: "betterleaks", mode: "git" },
        args: (dirs) => betterleaksArgs({ kind: "git", mirror }, writeConfig(dirs, config), dirs),
        limits: RUN_LIMITS["betterleaks-git"],
        ...(req.signal === undefined ? {} : { signal: req.signal }),
      },
      req.runner,
    );
  } catch {
    return failedLane("start_failed", "couldn't write Betterleaks' config for the run", "retry");
  }
  const read = readRun(run);
  if (!read.ok) return read.lane;

  const placed: PlacedHit[] = [];
  let unplaced = 0;
  for (const hit of read.hits) {
    const path = historyPath(hit.file);
    if (path === null || hit.commit === null) unplaced++;
    else placed.push({ hit, path, source: hit.commit });
  }
  const mapped = await mapHits(placed, {
    lane: "betterleaks-history",
    version: versionOf(req.pins),
    tracked: () => "history",
    readLines: null,
  });
  const dropped = unplaced + mapped.dropped;
  const notes = dropped > 0 ? [DROPPED_NOTE(dropped)] : [];
  return laneOf(read, { findings: mapped.findings, commitDates: mapped.commitDates, notes });
}

// DESIGN.md §6.6: a bare mirror clone, then `betterleaks git` on it; the clone is always removed
export async function runBetterleaksHistory(req: HistoryRequest): Promise<BetterleaksLane> {
  if (req.git === null) return { state: "not_checked", reason: NO_GIT_REASON };
  const installed = await installedBinary(req);
  if (!installed.ok) return installed.lane;
  const cloned = await withMirror(
    req.source,
    {
      git: req.git,
      ...(req.runner === undefined ? {} : { runner: req.runner }),
      ...(req.runner?.tmpRoot === undefined ? {} : { tmpRoot: req.runner.tmpRoot }),
      ...(req.signal === undefined ? {} : { signal: req.signal }),
      ...(req.githubRemote === undefined ? {} : { githubRemote: req.githubRemote }),
    },
    (mirror) => scanMirror(mirror, installed.binary, req),
  );
  if (cloned.ok) return cloned.value;
  if (cloned.failure === "cancelled") return { state: "cancelled" };
  const action = cloned.failure === "invalid_source" ? null : "retry";
  return failedLane(cloned.failure, cloned.message, action);
}
