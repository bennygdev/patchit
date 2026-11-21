import type { ApiErrorBody } from "../api/errors.ts";
import { openLocalFolder } from "../source/local.ts";
import type { ScanRoot } from "../source/scan-root.ts";
import { extractGithubTarball } from "../source/tarball.ts";
import type { PipelineEvent, ScanDeps, ScanSource } from "./types.ts";

export type OpenedSource =
  | { ok: true; root: ScanRoot; ref: string | null; commit: string | null }
  | { ok: false; error: ApiErrorBody }
  | { ok: false; error: "cancelled" };

// At most one download progress event per this many bytes, and one at the end
const PROGRESS_STEP = 4 * 1024 * 1024;

const NOT_CONNECTED: ApiErrorBody = {
  code: "github_not_connected",
  message: "Connect GitHub in Settings to scan this repository.",
};

// The tarball body, counted for progress and cancelled with the scan
async function* guarded(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal | undefined,
  emit: (event: PipelineEvent) => void,
): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  const stop = () => {
    reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", stop, { once: true });
  if (signal?.aborted) stop();
  let bytes = 0;
  let reported = 0;
  const progress = () => {
    reported = bytes;
    emit({
      event: "source.progress",
      data: { phase: "download", bytes, entries: 0, totalBytes: null },
    });
  };
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes - reported >= PROGRESS_STEP) progress();
      yield value;
    }
    finished = true;
    progress();
  } finally {
    signal?.removeEventListener("abort", stop);
    if (!finished) stop();
  }
}

async function openGithub(
  source: Extract<ScanSource, { kind: "github" }>,
  deps: ScanDeps,
): Promise<OpenedSource> {
  if (deps.github === null) return { ok: false, error: NOT_CONNECTED };
  const commit = await deps.github.resolveCommit(source.owner, source.name, source.ref);
  if (!commit.ok) return { ok: false, error: { code: commit.code, message: commit.message } };
  if (deps.signal?.aborted) return { ok: false, error: "cancelled" };
  // DESIGN.md §6.1: the tarball of the resolved commit, so the scan records what it read
  const tarball = await deps.github.openTarball(source.owner, source.name, commit.sha);
  if (!tarball.ok) return { ok: false, error: { code: tarball.code, message: tarball.message } };
  const extracted = await extractGithubTarball({
    tarball: guarded(tarball.body, deps.signal, deps.emit),
    tmpRoot: deps.tmpRoot,
  });
  if (!extracted.ok) return { ok: false, error: errorBody(extracted.error) };
  return { ok: true, root: extracted.root, ref: commit.ref, commit: commit.sha };
}

const errorBody = (error: { code: string; message: string }): ApiErrorBody => ({
  code: error.code,
  message: error.message,
});

// DESIGN.md §6: bring the code in; a cancel during the source wins over its outcome
export async function openSource(source: ScanSource, deps: ScanDeps): Promise<OpenedSource> {
  if (deps.signal?.aborted) return { ok: false, error: "cancelled" };
  let opened: OpenedSource;
  switch (source.kind) {
    case "github":
      opened = await openGithub(source, deps);
      break;
    case "local": {
      const local = await openLocalFolder({
        path: source.path,
        roots: deps.localRoots,
        tmpRoot: deps.tmpRoot,
        ...(deps.localLimits === undefined ? {} : { limits: deps.localLimits }),
      });
      opened = local.ok
        ? { ok: true, root: local.root, ref: null, commit: null }
        : { ok: false, error: errorBody(local.error) };
      break;
    }
    case "upload": {
      const finished = await source.staging.finish();
      opened = finished.ok
        ? { ok: true, root: finished.root, ref: null, commit: null }
        : { ok: false, error: errorBody(finished.error) };
      break;
    }
  }
  if (deps.signal?.aborted) {
    if (opened.ok) await opened.root.dispose();
    return { ok: false, error: "cancelled" };
  }
  return opened;
}
