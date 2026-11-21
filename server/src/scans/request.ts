import { freshPass } from "@patchit/core/ai/pass/state";
import type { AiSettings } from "@patchit/core/ai/providers";
import type { AiPassState } from "@patchit/core/api/common";
import type { ScanTrigger } from "@patchit/core/api/scans";
import type { ScanRequest, ScanSource, UploadHandle } from "@patchit/core/scan/types";
import type { RepoFile } from "../store/repos.ts";
import type { ScanFile } from "../store/scan-file.ts";
import type { Store } from "../store/store.ts";

export type JobFacts = {
  readonly scanId: string;
  readonly repoId: string;
  readonly trigger: ScanTrigger;
  readonly history: boolean;
  readonly upload: UploadHandle | null;
};

function sourceOf(repo: RepoFile, upload: UploadHandle | null): ScanSource {
  switch (repo.kind) {
    case "github": {
      const { owner, name, ref } = repo.github;
      return { kind: "github", label: repo.label, owner, name, ref };
    }
    case "local":
      return { kind: "local", label: repo.label, path: repo.local.path };
    case "upload":
      if (upload === null) throw new Error("an upload scan needs its upload");
      return { kind: "upload", label: repo.label, staging: upload };
  }
}

// DESIGN.md §8: built when the scan starts, so the previous scan is the newest finished one
export async function requestFor(
  store: Pick<Store, "scans" | "osvDownload">,
  repo: RepoFile,
  job: JobFacts,
  mode: "online" | "offline",
): Promise<ScanRequest> {
  const { scans } = await store.scans.list(repo.id);
  const previous = scans.find((s) => s.status === "done" && s.id !== job.scanId) ?? null;
  const downloaded = await store.osvDownload.get();
  return {
    scanId: job.scanId,
    repoId: repo.id,
    trigger: job.trigger,
    history: job.history,
    source: sourceOf(repo, job.upload),
    previous: previous?.findings ?? null,
    osv: { mode, lastDownloadAt: downloaded.kind === "ok" ? downloaded.value.downloadedAt : null },
  };
}

// DESIGN.md §10.7: what the pass will do once the scanners finish, shown while they run
export function plannedPass(ai: Pick<AiSettings, "autoExplain" | "provider">): AiPassState {
  if (!ai.autoExplain) return "off";
  return ai.provider === null ? "no_provider" : "queued";
}

// DESIGN.md §8 step 1: a queued scan is on disk at once, so a crash can't lose it unseen
export function queuedFile(
  job: JobFacts,
  source: { label: string; kind: ScanFile["source"]["kind"] },
  mode: "online" | "offline",
  at: Date,
  pass: AiPassState,
): ScanFile {
  return {
    schema: 1,
    id: job.scanId,
    repoId: job.repoId,
    status: "queued",
    trigger: job.trigger,
    startedAt: at.toISOString(),
    finishedAt: null,
    source: { ...source, ref: null, commit: null, history: job.history },
    error: null,
    lanes: [],
    data: { osv: { mode, databaseAt: null }, kev: null, epss: null },
    repoConfigs: [],
    repoConfigsCount: 0,
    skipped: [],
    skippedCount: 0,
    notes: [],
    findings: [],
    advisories: {},
    excerpts: {},
    targets: {},
    ai: freshPass(pass, at),
  };
}
