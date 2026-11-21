import { type ApiErrorBody, apiErrorBody } from "@patchit/core/api/errors";
import type { ThreatLookup } from "@patchit/core/threat/lookup";
import type { RepoFile } from "../store/repos.ts";
import { newCounts } from "./counts.ts";
import { pause } from "./schedule.ts";
import type { DailyRepoResult, DailyStore, EnqueueRefusal, ScanQueue, Timers } from "./types.ts";

export type RescanContext = {
  store: DailyStore;
  queue: ScanQueue;
  timers: Timers;
  now: () => Date;
  lookup: () => ThreatLookup | null;
  githubConnected: () => Promise<boolean>;
  pollMs: number;
  maxScanWaitMs: number;
  signal: AbortSignal;
};

const ENQUEUE_TRIES = 3;
// Fixed texts only: nothing thrown by a dependency reaches daily.json
const MESSAGES = {
  upload: "Uploaded folders can't be re-scanned. Upload the folder again to scan it.",
  github: "Connect GitHub in Settings to re-scan this repository.",
  busy: "The repository was still being scanned. It will be tried again tomorrow.",
  notFound: "The repository was removed before it could be re-scanned.",
  refused: "patchit couldn't start the re-scan. It will be tried again tomorrow.",
  unexpected:
    "patchit hit an unexpected error during the re-scan. It will be tried again tomorrow.",
  unfinished: "The re-scan didn't finish. It will be tried again tomorrow.",
  cancelled: "The re-scan was cancelled.",
} as const;

const err = (code: string, message: string): ApiErrorBody => ({ code, message });

const skipped = (repoId: string, error: ApiErrorBody): DailyRepoResult => ({
  repoId,
  outcome: "skipped",
  scanId: null,
  error,
});

const failed = (repoId: string, scanId: string | null, error: ApiErrorBody): DailyRepoResult => ({
  repoId,
  outcome: "failed",
  scanId,
  error,
});

function refusalResult(repoId: string, reason: EnqueueRefusal): DailyRepoResult {
  switch (reason) {
    case "reupload_required":
      return skipped(repoId, err(reason, MESSAGES.upload));
    case "github_not_connected":
      return skipped(repoId, err(reason, MESSAGES.github));
    case "scan_in_progress":
      return failed(repoId, null, err(reason, MESSAGES.busy));
    case "not_found":
      return failed(repoId, null, err(reason, MESSAGES.notFound));
    default:
      return failed(repoId, null, err(reason, MESSAGES.refused));
  }
}

// A user's scan goes first: the daily job queues only while the queue is empty
async function waitForIdle(ctx: RescanContext): Promise<void> {
  while (ctx.queue.isBusy() && !ctx.signal.aborted) {
    await pause(ctx.timers, ctx.pollMs, ctx.signal);
  }
}

type Finished = { status: "done" | "failed" | "cancelled"; error: ApiErrorBody | null };

// Done when the scan file says so; an idle queue twice in a row with no result means it was lost
async function waitForScan(
  ctx: RescanContext,
  repoId: string,
  scanId: string,
): Promise<Finished | "stopped" | "lost"> {
  const deadline = ctx.now().getTime() + ctx.maxScanWaitMs;
  let idleChecks = 0;
  for (;;) {
    if (ctx.signal.aborted) return "stopped";
    const read = await ctx.store.scans.get(repoId, scanId);
    if (read.kind === "ok" && read.value.status !== "queued" && read.value.status !== "running") {
      return { status: read.value.status, error: read.value.error };
    }
    idleChecks = ctx.queue.isBusy() ? 0 : idleChecks + 1;
    if (idleChecks >= 2 || ctx.now().getTime() >= deadline) return "lost";
    await pause(ctx.timers, ctx.pollMs, ctx.signal);
  }
}

async function enqueue(
  ctx: RescanContext,
  repoId: string,
): Promise<{ ok: true; scanId: string } | { ok: false; result: DailyRepoResult } | "stopped"> {
  for (let attempt = 1; ; attempt++) {
    await waitForIdle(ctx);
    if (ctx.signal.aborted) return "stopped";
    const queued = await ctx.queue.enqueueScan(repoId, { trigger: "daily", history: false });
    if (queued.ok) return queued;
    if (queued.reason !== "scan_in_progress" || attempt >= ENQUEUE_TRIES) {
      return { ok: false, result: refusalResult(repoId, queued.reason) };
    }
    await pause(ctx.timers, ctx.pollMs, ctx.signal);
  }
}

function scanError(error: ApiErrorBody | null): ApiErrorBody {
  const parsed = apiErrorBody.safeParse(error);
  return parsed.success ? parsed.data : err("internal_error", MESSAGES.unexpected);
}

// DESIGN.md §14 and §6.6: one repository, through the normal queue, never with history
export async function rescanOne(
  ctx: RescanContext,
  repo: RepoFile,
): Promise<DailyRepoResult | "stopped"> {
  if (repo.kind === "upload") return refusalResult(repo.id, "reupload_required");
  if (repo.kind === "github" && !(await ctx.githubConnected())) {
    return refusalResult(repo.id, "github_not_connected");
  }
  const queued = await enqueue(ctx, repo.id);
  if (queued === "stopped") return "stopped";
  if (!queued.ok) return queued.result;
  const finished = await waitForScan(ctx, repo.id, queued.scanId);
  if (finished === "stopped") return "stopped";
  if (finished === "lost") {
    return failed(repo.id, queued.scanId, err("internal_error", MESSAGES.unfinished));
  }
  if (finished.status === "cancelled") {
    return failed(repo.id, queued.scanId, err("cancelled", MESSAGES.cancelled));
  }
  if (finished.status === "failed")
    return failed(repo.id, queued.scanId, scanError(finished.error));
  const counts = await newCounts(ctx.store, repo.id, queued.scanId, ctx.lookup(), ctx.now()).catch(
    () => null,
  );
  return { repoId: repo.id, outcome: "scanned", scanId: queued.scanId, counts };
}

// Anything a dependency throws becomes a failed result with a fixed message
export async function rescanSafely(
  ctx: RescanContext,
  repo: RepoFile,
): Promise<DailyRepoResult | "stopped"> {
  try {
    return await rescanOne(ctx, repo);
  } catch {
    return failed(repo.id, null, err("internal_error", MESSAGES.unexpected));
  }
}
