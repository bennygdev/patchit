import type { RepoSummary } from "@patchit/core/api/repos";
import type { ApiClient } from "../client.ts";
import { clientFailure, failed } from "../failure.ts";
import type { FakeContext } from "./client.ts";
import { repoIds } from "./ids.ts";
import { getScenario } from "./scenario.ts";
import { appInfo, checkoutStats, githubRepos } from "./system.ts";

type SourceMethods = Pick<
  ApiClient,
  | "getApp"
  | "listRepos"
  | "getRepo"
  | "createRepo"
  | "patchRepo"
  | "forgetRepo"
  | "getStats"
  | "exportFile"
  | "uploadFolder"
>;

const LOCAL_MESSAGES = {
  outside: "Only folders under the mounted /src can be scanned. Mount the folder there.",
  relative: "Type the folder's full path, starting from the drive or /.",
  network:
    "patchit scans folders on this computer only. Copy the folder to a local drive, then type that path.",
};
// The fake is a Windows machine, where two leading slashes name a network or device path
const NETWORK = /^[\\/]{2}/;
const UNDER_SRC = /^\/src(?:\/|$)/;
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\/)/;

function newRepo(fields: Pick<RepoSummary, "kind" | "label" | "github" | "local">): RepoSummary {
  return {
    ...fields,
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    dailyRescan: fields.kind !== "upload",
    lastScan: null,
    baseline: null,
    counts: null,
  };
}

export function sourcesApi(ctx: FakeContext, startScan: ApiClient["startScan"]): SourceMethods {
  const { store } = ctx;
  // A first run hides the fake history but keeps what was added since the page loaded
  const loadedAt = new Date().toISOString();
  const visibleRepos = () =>
    getScenario().firstRun ? store.repos.filter((r) => r.createdAt >= loadedAt) : store.repos;

  return {
    getApp: () => {
      const { mode, githubApp, git } = getScenario();
      const localRoots = mode === "docker" ? ["/src"] : null;
      return ctx.reply({
        ...appInfo,
        mode,
        localRoots,
        features: { ...appInfo.features, githubApp, history: git },
      });
    },

    // Newest scan first (DESIGN.md §16.7)
    listRepos: () =>
      ctx.reply({
        repos: [...visibleRepos()].sort((a, b) =>
          (b.lastScan?.startedAt ?? b.createdAt).localeCompare(
            a.lastScan?.startedAt ?? a.createdAt,
          ),
        ),
      }),

    async getRepo(repoId) {
      const repo = store.repos.find((r) => r.id === repoId);
      if (!repo) return ctx.fail(404, "not_found", "That repository isn't saved any more.");
      return ctx.reply({ repo });
    },

    async createRepo(body) {
      if (body.kind === "github") {
        const existing = store.repos.find(
          (r) => r.github?.owner === body.owner && r.github.name === body.name,
        );
        if (existing) {
          return ctx.fail(409, "already_exists", "This repository is already saved.", [
            { repoId: existing.id },
          ]);
        }
        const listed = githubRepos.repos.find(
          (r) => r.owner === body.owner && r.name === body.name,
        );
        const repo = newRepo({
          kind: "github",
          label: `${body.owner}/${body.name}`,
          github: {
            owner: body.owner,
            name: body.name,
            defaultBranch: listed?.defaultBranch ?? "main",
            ref: body.ref ?? null,
            private: listed?.private ?? false,
          },
          local: null,
        });
        store.repos.push(repo);
        return ctx.reply({ repo });
      }
      // DESIGN.md §16.7: the same answers the real server gives for a path it can't use
      if (NETWORK.test(body.path)) {
        return ctx.fail(400, "invalid_path", LOCAL_MESSAGES.network);
      }
      if (!ABSOLUTE.test(body.path)) {
        return ctx.fail(400, "invalid_path", LOCAL_MESSAGES.relative);
      }
      if (getScenario().mode === "docker" && !UNDER_SRC.test(body.path)) {
        return ctx.fail(400, "invalid_path", LOCAL_MESSAGES.outside);
      }
      const label = body.path.split(/[\\/]/).filter(Boolean).pop() ?? body.path;
      const repo = newRepo({ kind: "local", label, github: null, local: { path: body.path } });
      store.repos.push(repo);
      return ctx.reply({ repo });
    },

    async patchRepo(repoId, body) {
      const repo = store.repos.find((r) => r.id === repoId);
      if (!repo) return ctx.fail(404, "not_found", "That repository isn't saved any more.");
      if (body.dailyRescan !== undefined) repo.dailyRescan = body.dailyRescan;
      if (body.label !== undefined) repo.label = body.label;
      return ctx.reply({ repo });
    },

    async forgetRepo(repoId) {
      store.repos = store.repos.filter((r) => r.id !== repoId);
      store.scans = store.scans.filter((s) => s.repoId !== repoId);
      store.findings.delete(repoId);
      store.units.delete(repoId);
      return ctx.done();
    },

    async getStats(repoId) {
      if (repoId === repoIds.checkout) return ctx.reply(checkoutStats);
      return ctx.reply({ points: [], timeToFix: { medianDays: null, count: 0 } });
    },

    // A small stand-in file, so the prototype downloads something it can name
    exportFile(repoId, query) {
      const repo = store.repos.find((r) => r.id === repoId);
      if (!repo) return ctx.fail(404, "not_found", "That repository isn't saved.");
      const date = new Date().toISOString().slice(0, 10);
      const slug = repo.label
        .replace(/[^A-Za-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase();
      const text = JSON.stringify({ prototype: true, format: query.format, repo: repo.label });
      const blob = new Blob([text], { type: "application/json" });
      return ctx.reply({ name: `patchit-${slug}-${date}.${query.format}`, blob });
    },

    // Batches as DESIGN.md §6.2 sends them; the fake only counts
    async uploadFolder({ label, files, signal, repoId }, onProgress) {
      const again = repoId === undefined ? null : store.repos.find((r) => r.id === repoId);
      if (again === undefined)
        return ctx.fail(404, "not_found", "There's no saved repository with that ID.");
      if (again && again.kind !== "upload") {
        return ctx.fail(
          422,
          "invalid_state",
          "Only uploaded folders are scanned by uploading again.",
        );
      }
      for (let sent = 0; sent < files.length; sent += 40) {
        await new Promise((resolve) => setTimeout(resolve, ctx.options.tickMs));
        if (signal?.aborted) return failed(clientFailure("cancelled"));
        const sentFiles = Math.min(files.length, sent + 40);
        const sentBytes = files.slice(0, sentFiles).reduce((sum, f) => sum + f.bytes, 0);
        onProgress({ sentFiles, sentBytes, skipped: [] });
      }
      const repo = again ?? newRepo({ kind: "upload", label, github: null, local: null });
      if (!again) store.repos.push(repo);
      const started = await startScan(repo.id, { history: false, trigger: "user" });
      if (!started.ok) return started;
      return ctx.reply({ repoId: repo.id, scanId: started.data.scanId });
    },
  };
}
