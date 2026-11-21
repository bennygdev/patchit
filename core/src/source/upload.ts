import { UPLOAD_IDLE_MS, UPLOAD_LIMITS, type UploadLimits } from "./caps.ts";
import {
  type CapName,
  tooLarge,
  type UnsafeProblem,
  unsafePathWords,
  writeFailed,
} from "./errors.ts";
import { createIntake, type IntakeDecision } from "./intake.ts";
import { createScanRoot, type ScanRoot, type SkippedPath } from "./scan-root.ts";
import { makeTempDir, removeTree } from "./temp.ts";
import { createTreeWriter } from "./tree-writer.ts";
import { type BatchFile, decodeBase64, parseUploadBatch } from "./upload-batch.ts";

export type UploadError =
  | {
      code: "invalid_request" | "payload_too_large" | "invalid_state" | "write_failed";
      message: string;
      cancelled: boolean;
    }
  | { code: "invalid_path"; problem: UnsafeProblem; message: string; cancelled: true }
  | { code: "upload_limit"; cap: CapName; message: string; cancelled: true };

export type UploadBatchResult =
  | { ok: true; accepted: number; skipped: SkippedPath[]; totals: { files: number; bytes: number } }
  | { ok: false; error: UploadError };

export type UploadFinish = { ok: true; root: ScanRoot } | { ok: false; error: UploadError };

// DESIGN.md §16.8: the limits the browser is told, under the API's names
export type UploadApiLimits = {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  maxBatchBytes: number;
  maxDepth: number;
  maxPathBytes: number;
};

export type UploadStaging = {
  readonly limits: UploadApiLimits;
  expiresAt(): Date;
  addBatch(body: Uint8Array | string): Promise<UploadBatchResult>;
  // Ends the upload; the scan root then owns the folder and removes it when disposed
  finish(): Promise<UploadFinish>;
  // Removes the folder unless the upload has finished; idempotent
  cancel(): Promise<void>;
};

export type UploadOptions = {
  tmpRoot: string;
  // What the browser says it will send, checked against the caps before anything is written
  fileCount: number;
  totalBytes: number;
  now?: () => number;
  limits?: UploadLimits;
};

type Write = Extract<IntakeDecision, { action: "write" }>;

const closed: UploadError = {
  code: "invalid_state",
  message: "This upload has finished or was cancelled. Pick the folder again.",
  cancelled: false,
};

function overCap(cap: CapName, limit: number): UploadError {
  const message = `${tooLarge(cap, limit).message} The upload was cancelled.`;
  return { code: "upload_limit", cap, message, cancelled: true };
}

function unsafePath(problem: UnsafeProblem): UploadError {
  const words = unsafePathWords(problem);
  const message = `A file has an unsafe path (${words}), so the upload was cancelled.`;
  return { code: "invalid_path", problem, message, cancelled: true };
}

// DESIGN.md §6.2: every path is checked here, whatever the browser already did
export async function createUploadStaging(
  options: UploadOptions,
): Promise<{ ok: true; staging: UploadStaging } | { ok: false; error: UploadError }> {
  const limits = options.limits ?? UPLOAD_LIMITS;
  const now = options.now ?? Date.now;
  if (options.fileCount > limits.maxEntries)
    return { ok: false, error: overCap("entries", limits.maxEntries) };
  if (options.totalBytes > limits.maxTotalBytes) {
    return { ok: false, error: overCap("total_bytes", limits.maxTotalBytes) };
  }
  let root: string;
  try {
    root = await makeTempDir(options.tmpRoot, "patchit-upload-");
  } catch (error) {
    return {
      ok: false,
      error: { code: "write_failed", message: writeFailed(error).message, cancelled: true },
    };
  }

  const intake = createIntake({ limits, skipList: true, refusals: "refuse" });
  const writer = createTreeWriter(root);
  const state = { phase: "open" as "open" | "finished" | "cancelled", lastActivity: now() };
  let removal: Promise<void> | null = null;
  const remove = () => {
    removal ??= removeTree(root);
    return removal;
  };
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };
  const cancelWith = async (error: UploadError): Promise<UploadBatchResult> => {
    state.phase = "cancelled";
    await remove();
    return { ok: false, error };
  };

  const addBatch = async (body: Uint8Array | string): Promise<UploadBatchResult> => {
    if (state.phase !== "open") return { ok: false, error: closed };
    state.lastActivity = now();
    const parsed = parseUploadBatch(body, limits.maxBatchBytes);
    if (!parsed.ok)
      return { ok: false, error: { code: parsed.code, message: parsed.message, cancelled: false } };
    // The whole batch is checked before any of it is written
    const writes: [Write, BatchFile][] = [];
    const skipped: SkippedPath[] = [];
    for (const file of parsed.files) {
      const decision = intake.consider(file.path, "file", file.size);
      if (decision.action === "refuse") return cancelWith(unsafePath(decision.refusal));
      if (decision.action === "over_cap") return cancelWith(overCap(decision.cap, decision.limit));
      if (decision.action === "write") writes.push([decision, file]);
      else if (decision.reason !== null)
        skipped.push({ path: decision.path, reason: decision.reason });
    }
    let accepted = 0;
    for (const [write, file] of writes) {
      let outcome: Awaited<ReturnType<typeof writer.writeFile>>;
      try {
        outcome = await writer.writeFile(write.segments, decodeBase64(file.contentBase64));
      } catch (error) {
        return cancelWith({
          code: "write_failed",
          message: writeFailed(error).message,
          cancelled: true,
        });
      }
      if (outcome === "outside") return cancelWith(unsafePath("escapes_root"));
      if (outcome === "clash") {
        intake.recordClash(write.path, file.size);
        skipped.push({ path: write.path, reason: "case_clash" });
      } else {
        accepted += 1;
      }
    }
    state.lastActivity = now();
    return { ok: true, accepted, skipped, totals: { ...intake.totals } };
  };

  const staging: UploadStaging = {
    limits: {
      maxFiles: limits.maxEntries,
      maxTotalBytes: limits.maxTotalBytes,
      maxFileBytes: limits.maxFileBytes,
      maxBatchBytes: limits.maxBatchBytes,
      maxDepth: limits.maxDepth,
      maxPathBytes: limits.maxPathBytes,
    },
    expiresAt: () => new Date(state.lastActivity + UPLOAD_IDLE_MS),
    addBatch: (body) => serial(() => addBatch(body)),
    finish: () =>
      serial(async (): Promise<UploadFinish> => {
        if (state.phase !== "open") return { ok: false, error: closed };
        state.phase = "finished";
        const fields = { kind: "upload" as const, path: root, betterleaksPath: root };
        return { ok: true, root: createScanRoot({ ...fields, report: intake.report() }, [root]) };
      }),
    cancel: () =>
      serial(async () => {
        if (state.phase === "finished") return;
        state.phase = "cancelled";
        await remove();
      }),
  };
  return { ok: true, staging };
}
