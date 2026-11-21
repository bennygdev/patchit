import { isAbsolute } from "node:path";
import type { ScanRoot } from "../../source/scan-root.ts";
import { readTrackedPaths, trackedStatus } from "../git/tracked.ts";
import type { GitBinary } from "../run/git.ts";
import { RUN_LIMITS } from "../run/limits.ts";
import { runScanner, type ScannerRun } from "../run/scanner.ts";
import { betterleaksArgs } from "./args.ts";
import { betterleaksConfig, writeConfig } from "./config.ts";
import { readLines } from "./line-reader.ts";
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
import { treePath } from "./paths.ts";

export type WorkingTreeRequest = BetterleaksRequest & {
  // The pipeline runs this lane only when the source has a Betterleaks target (DESIGN.md §6.3)
  readonly root: Pick<ScanRoot, "kind" | "path"> & { readonly betterleaksPath: string };
  // The system's git, for tracked status in local folders; null means unknown (DESIGN.md §5.10)
  readonly git: GitBinary | null;
};

export const DROPPED_NOTE = (count: number) =>
  `${count} Betterleaks ${count === 1 ? "result was" : "results were"} left out: the path was outside the scan folder or couldn't be stored.`;
export const UNKNOWN_TRACKING_NOTE =
  "Tracked or not is unknown: the folder isn't a git repository, or git couldn't read it.";

// DESIGN.md §5.6: `betterleaks dir` on the Betterleaks target; then tracked status, suppressions
export async function runBetterleaksWorkingTree(req: WorkingTreeRequest): Promise<BetterleaksLane> {
  const platform = req.hostPlatform ?? process.platform;
  const target = req.root.betterleaksPath;
  if (!isAbsolute(target) || !isAbsolute(req.root.path)) {
    return failedLane(
      "patchit_bug",
      "patchit gave Betterleaks a relative folder: a patchit bug",
      null,
    );
  }
  const installed = await installedBinary(req);
  if (!installed.ok) return installed.lane;

  const scope =
    req.root.kind === "local" ? ({ kind: "local", target } as const) : ({ kind: "plain" } as const);
  const config = betterleaksConfig(scope, platform);
  let run: ScannerRun;
  try {
    run = await (req.run ?? runScanner)(
      {
        binary: installed.binary,
        tool: { tool: "betterleaks", mode: "dir" },
        args: (dirs) => betterleaksArgs({ kind: "dir", target }, writeConfig(dirs, config), dirs),
        limits: RUN_LIMITS["betterleaks-dir"],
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
  const diskPaths = new Map<string, string>();
  let outside = 0;
  for (const hit of read.hits) {
    const where = treePath(hit.file, target, platform);
    if (where === null) {
      outside++;
      continue;
    }
    placed.push({ hit, path: where.path, source: "" });
    diskPaths.set(where.path, where.diskPath);
  }

  const local = req.root.kind === "local";
  const gitDeps = {
    git: req.git,
    platform,
    ...(req.runner === undefined ? {} : { runner: req.runner }),
    ...(req.signal === undefined ? {} : { signal: req.signal }),
  };
  const tracked = local ? await readTrackedPaths(req.root.path, gitDeps) : null;
  const mapped = await mapHits(placed, {
    lane: "betterleaks",
    version: versionOf(req.pins),
    tracked: (path) => trackedStatus(path, req.root.kind, tracked),
    readLines: (path, lines) => {
      const disk = diskPaths.get(path);
      return disk === undefined ? Promise.resolve(new Map()) : readLines(target, disk, lines);
    },
  });
  const notes: string[] = [];
  const dropped = outside + mapped.dropped;
  if (dropped > 0) notes.push(DROPPED_NOTE(dropped));
  if (local && tracked === null && mapped.findings.length > 0) notes.push(UNKNOWN_TRACKING_NOTE);
  return laneOf(read, { findings: mapped.findings, commitDates: {}, notes });
}
