import { freshPass, isActive, type PassState } from "@patchit/core/ai/pass/state";
import type { AiPassState, FindingCounts } from "@patchit/core/api/common";
import type { ApiErrorBody } from "@patchit/core/api/errors";
import type { ScanTrigger } from "@patchit/core/api/scans";
import { runScan } from "@patchit/core/scan/run-scan";
import type { PipelineEvent, ScanDeps, UploadHandle } from "@patchit/core/scan/types";
import { scanDetailOf } from "../services/views.ts";
import type { ScanFile } from "../store/scan-file.ts";
import type { Store } from "../store/store.ts";
import type { ScanEvents } from "./events.ts";
import { queuedFile, requestFor } from "./request.ts";

export type EnqueueRefusal =
  | "scan_in_progress"
  | "reupload_required"
  | "github_not_connected"
  | "not_found"
  | "invalid_state";

export type EnqueueResult =
  | { readonly ok: true; readonly scanId: string }
  | { readonly ok: false; readonly reason: EnqueueRefusal; readonly message: string };

export type CancelResult = "cancelled" | "finished" | "not_found";

export type ScanManager = {
  // Resolves once the scan is queued; the daily job polls the scan file for the end
  enqueueScan(
    repoId: string,
    options: { trigger: ScanTrigger; history: boolean },
  ): Promise<EnqueueResult>;
  enqueueUpload(repoId: string, label: string, upload: UploadHandle): Promise<EnqueueResult>;
  // True while any scan is queued or running; false only after its file is written
  isBusy(): boolean;
  cancel(scanId: string): Promise<CancelResult>;
  // Before Forget: the repository's queued or running scan stops, and nothing it found is kept
  cancelRepo(repoId: string): Promise<void>;
  recover(): Promise<number>;
  idle(): Promise<void>;
  close(): Promise<void>;
};

export type ManagerDeps = {
  readonly store: Pick<Store, "repos" | "scans" | "osvDownload">;
  readonly events: ScanEvents;
  readonly osvMode: () => "online" | "offline";
  readonly hasGit: boolean;
  readonly githubConnected: () => Promise<boolean>;
  // Before each scan: installs missing scanners (npx), so the first scan downloads them
  readonly prepare: () => Promise<void>;
  readonly scanDeps: (signal: AbortSignal, emit: (e: PipelineEvent) => void) => Promise<ScanDeps>;
  readonly counts: (repoId: string, scanId: string) => Promise<FindingCounts | null>;
  // The pass state a queued scan shows until the scanners finish
  readonly plannedPass: () => AiPassState;
  // DESIGN.md §8 step 11: starts the AI pass; null when there's none to start
  readonly afterScan: ((ref: { repoId: string; scanId: string }) => Promise<PassState>) | null;
  readonly now: () => number;
  readonly newId: () => string;
  readonly log: (line: string) => void;
  readonly run?: typeof runScan;
};

// A pipeline result, or one patchit wrote itself for a scan that never ran
type Outcome = { scan: Omit<ScanFile, "schema" | "ai">; osvDownloadedAt: string | null };

type Job = {
  readonly scanId: string;
  readonly repoId: string;
  readonly trigger: ScanTrigger;
  readonly history: boolean;
  readonly upload: UploadHandle | null;
  readonly controller: AbortController;
  running: boolean;
};

const MESSAGES = {
  busy: "This repository already has a scan queued or running. Wait for it, or cancel it.",
  notFound: "There's no saved repository with that ID.",
  upload: "Uploaded folders can't be scanned again. Upload the folder again.",
  noGit: "History scans need git, which patchit didn't find. Install git, or scan without history.",
  github: "Connect GitHub in Settings to scan this repository.",
  interrupted: "patchit stopped during the scan. Scan again.",
  crashed: "patchit hit an unexpected error during the scan. Scan again; the log has the details.",
} as const;

const refuse = (reason: EnqueueRefusal, message: string): EnqueueResult => ({
  ok: false,
  reason,
  message,
});

export function createScanManager(deps: ManagerDeps): ScanManager {
  const jobs = new Map<string, Job>();
  const queue: Job[] = [];
  let running: Promise<void> | null = null;
  const run = deps.run ?? runScan;
  const iso = () => new Date(deps.now()).toISOString();

  const add = async (job: Job, label: string, kind: ScanFile["source"]["kind"]) => {
    const pass = deps.afterScan === null ? "off" : deps.plannedPass();
    const file = queuedFile(job, { label, kind }, deps.osvMode(), new Date(deps.now()), pass);
    const written = await deps.store.scans.put(file);
    if (!written.ok) return refuse("not_found", MESSAGES.notFound);
    jobs.set(job.scanId, job);
    queue.push(job);
    deps.events.open(scanDetailOf(file, null));
    pump();
    return { ok: true, scanId: job.scanId } as const;
  };

  const newJob = (
    repoId: string,
    trigger: ScanTrigger,
    history: boolean,
    upload: UploadHandle | null,
  ): Job => ({
    scanId: deps.newId(),
    repoId,
    trigger,
    history,
    upload,
    controller: new AbortController(),
    running: false,
  });

  const busyRepo = (repoId: string) => [...jobs.values()].some((j) => j.repoId === repoId);

  // The final write comes before the job leaves `jobs`, so isBusy() never lies to the daily job
  const finish = async (job: Job, output: Outcome) => {
    const done = output.scan.status === "done" && deps.afterScan !== null;
    const file: ScanFile = {
      ...output.scan,
      schema: 1,
      ai: freshPass(done ? "queued" : "off", new Date(deps.now())),
    };
    const written = await deps.store.scans.put(file);
    if (!written.ok)
      deps.log("A scan finished after its repository was forgotten; it wasn't kept.");
    if (output.osvDownloadedAt !== null) {
      await deps.store.osvDownload.put({ schema: 1, downloadedAt: output.osvDownloadedAt });
    }
    const counts = file.status === "done" ? await deps.counts(job.repoId, job.scanId) : null;
    deps.events.replace(scanDetailOf(file, counts));
    const at = file.finishedAt ?? iso();
    deps.events.publish(job.scanId, { event: "scan.status", data: { status: file.status, at } });
    deps.events.publish(job.scanId, { event: "scan.done", data: { status: file.status, counts } });
    jobs.delete(job.scanId);
    const pass = done && written.ok ? await startPass(job) : null;
    // DESIGN.md §16.10: the stream stays open while the AI pass goes on; the pass ends it
    if (pass === null || !isActive(pass)) deps.events.end(job.scanId);
  };

  const startPass = async (job: Job): Promise<PassState | null> => {
    try {
      return (await deps.afterScan?.({ repoId: job.repoId, scanId: job.scanId })) ?? null;
    } catch (error) {
      deps.log(`The AI pass didn't start: ${error instanceof Error ? error.name : "error"}`);
      return null;
    }
  };

  const failedOutput = (base: ScanFile, error: ApiErrorBody): Outcome => ({
    scan: { ...base, status: "failed", finishedAt: iso(), error },
    osvDownloadedAt: null,
  });

  const execute = async (job: Job) => {
    job.running = true;
    const read = await deps.store.scans.get(job.repoId, job.scanId);
    const repo = await deps.store.repos.get(job.repoId);
    if (read.kind !== "ok" || repo.kind !== "ok") {
      jobs.delete(job.scanId);
      await job.upload?.cancel();
      deps.events.end(job.scanId);
      return;
    }
    const base = read.value;
    let output: Outcome;
    try {
      await deps.prepare();
      const updated = await deps.store.scans.update(job.repoId, job.scanId, (s) => ({
        ...s,
        status: "running",
        startedAt: iso(),
      }));
      if (!updated.ok) throw new Error("the scan file couldn't be updated");
      const emit = (event: PipelineEvent) => deps.events.publish(job.scanId, event);
      const scanDeps = await deps.scanDeps(job.controller.signal, emit);
      const request = await requestFor(deps.store, repo.value, job, deps.osvMode());
      output = await run(request, { ...scanDeps, signal: job.controller.signal });
    } catch (error) {
      deps.log(`A scan stopped unexpectedly: ${error instanceof Error ? error.name : "error"}`);
      await job.upload?.cancel().catch(() => undefined);
      output = failedOutput(base, { code: "internal_error", message: MESSAGES.crashed });
    }
    await finish(job, output);
  };

  // DESIGN.md §2.3: one scan at a time, across every repository, in the order they were queued
  const pump = () => {
    if (running !== null) return;
    const job = queue.shift();
    if (job === undefined) return;
    running = execute(job)
      .catch((error: unknown) => {
        jobs.delete(job.scanId);
        deps.log(`A scan couldn't be stored: ${error instanceof Error ? error.name : "error"}`);
        deps.events.end(job.scanId);
      })
      .finally(() => {
        running = null;
        pump();
      });
  };

  const cancel = async (scanId: string): Promise<CancelResult> => {
    const job = jobs.get(scanId);
    if (job === undefined) {
      const repoId = await deps.store.scans.locate(scanId);
      return repoId === null ? "not_found" : "finished";
    }
    if (job.running) {
      job.controller.abort();
      return "cancelled";
    }
    queue.splice(queue.indexOf(job), 1);
    const read = await deps.store.scans.get(job.repoId, job.scanId);
    await job.upload?.cancel();
    if (read.kind === "ok") {
      const cancelled = { ...read.value, status: "cancelled" as const, finishedAt: iso() };
      await finish(job, { scan: cancelled, osvDownloadedAt: null });
    } else jobs.delete(scanId);
    return "cancelled";
  };

  return {
    async enqueueScan(repoId, options) {
      const repo = await deps.store.repos.get(repoId);
      if (repo.kind !== "ok") return refuse("not_found", MESSAGES.notFound);
      if (repo.value.kind === "upload") return refuse("reupload_required", MESSAGES.upload);
      if (options.history && !deps.hasGit) return refuse("invalid_state", MESSAGES.noGit);
      if (busyRepo(repoId)) return refuse("scan_in_progress", MESSAGES.busy);
      if (repo.value.kind === "github" && !(await deps.githubConnected())) {
        return refuse("github_not_connected", MESSAGES.github);
      }
      const job = newJob(repoId, options.trigger, options.history, null);
      return add(job, repo.value.label, repo.value.kind);
    },
    async enqueueUpload(repoId, label, upload) {
      if (busyRepo(repoId)) {
        await upload.cancel();
        return refuse("scan_in_progress", MESSAGES.busy);
      }
      const added = await add(newJob(repoId, "user", false, upload), label, "upload");
      if (!added.ok) await upload.cancel();
      return added;
    },
    isBusy: () => jobs.size > 0,
    cancel,
    async cancelRepo(repoId) {
      for (const job of [...jobs.values()]) if (job.repoId === repoId) await cancel(job.scanId);
    },
    async recover() {
      const { scans } = await deps.store.scans.all();
      let marked = 0;
      for (const scan of scans) {
        if (scan.status !== "queued" && scan.status !== "running") continue;
        const error = { code: "interrupted", message: MESSAGES.interrupted };
        const at = iso();
        await deps.store.scans.update(scan.repoId, scan.id, (s) => ({
          ...s,
          status: "failed",
          finishedAt: at,
          error,
        }));
        marked++;
      }
      return marked;
    },
    async idle() {
      while (running !== null) await running;
    },
    async close() {
      for (const job of queue.splice(0)) {
        jobs.delete(job.scanId);
        await job.upload?.cancel();
      }
      for (const job of jobs.values()) job.controller.abort();
      while (running !== null) await running;
    },
  };
}
