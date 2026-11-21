import type { RepoSummary } from "@patchit/core/api/repos";
import type { ApiClient } from "../client.ts";
import { clientFailure, failed } from "../failure.ts";
import type { FakeContext } from "./client.ts";
import { repoIds } from "./ids.ts";
import { getScenario } from "./scenario.ts";
import {
  appInfo,
  checkoutStats,
  connectedGithub,
  disconnectedGithub,
  githubRepos,
} from "./system.ts";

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
  | "getGithub"
  | "startDeviceFlow"
  | "getDeviceFlow"
  | "cancelDeviceFlow"
  | "connectPat"
  | "disconnectGithub"
  | "listGithubRepos"
>;

const FLOW_SECONDS = 900;
const AUTO_CONNECT_MS = 10_000;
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
const CLASSIC_WARNING =
  "This is a classic token, which can reach every repository your account can. A fine-grained token with Contents read on the repositories you pick is safer.";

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

    getGithub: () => ctx.reply(store.github),

    async startDeviceFlow() {
      if (!getScenario().githubApp) {
        return ctx.fail(
          503,
          "github_app_not_configured",
          "No GitHub App is set up. Add your own app's client ID in Settings, or paste a fine-grained token.",
        );
      }
      for (const flow of store.flows.values()) flow.cancelled = true;
      const flow = {
        id: crypto.randomUUID(),
        startedAt: Date.now(),
        expiresAt: Date.now() + FLOW_SECONDS * 1000,
        cancelled: false,
      };
      store.flows.set(flow.id, flow);
      return ctx.reply({
        flowId: flow.id,
        userCode: "K7QF-29XM",
        verificationUri: "https://github.com/login/device",
        expiresAt: new Date(flow.expiresAt).toISOString(),
        intervalSeconds: 5,
      });
    },

    // The server polls GitHub; the web polls this every 2 seconds (DESIGN.md §16.6)
    async getDeviceFlow(flowId) {
      const flow = store.flows.get(flowId);
      if (!flow) return ctx.fail(404, "not_found", "That sign-in has ended. Get a new code.");
      const expiresAt = new Date(flow.expiresAt).toISOString();
      const status = (state: "pending" | "connected" | "expired" | "denied" | "cancelled") =>
        ctx.reply({
          state,
          expiresAt,
          login: state === "connected" ? "sam-lee" : null,
          error: null,
        });
      if (flow.cancelled) return status("cancelled");
      const outcome = getScenario().device;
      if (outcome === "failed") {
        return ctx.reply({
          state: "failed",
          expiresAt,
          login: null,
          error: {
            code: "device_flow_disabled",
            message: "GitHub says device sign-in is turned off for this app.",
          },
        });
      }
      if (outcome === "expired" || Date.now() > flow.expiresAt) return status("expired");
      if (outcome === "denied") return status("denied");
      const autoDone = outcome === "auto" && Date.now() - flow.startedAt > AUTO_CONNECT_MS;
      if (outcome === "connected" || autoDone) {
        store.github = structuredClone(connectedGithub);
        return status("connected");
      }
      return status("pending");
    },

    async cancelDeviceFlow(flowId) {
      const flow = store.flows.get(flowId);
      if (flow) flow.cancelled = true;
      return ctx.done();
    },

    async connectPat(token) {
      const classic = token.startsWith("ghp_");
      if (!classic && !token.startsWith("github_pat_")) {
        return ctx.fail(
          502,
          "invalid_token",
          "GitHub didn't accept that token. Check it and try again.",
        );
      }
      store.github = {
        ...structuredClone(connectedGithub),
        method: "pat",
        accessExpiresAt: null,
        refreshExpiresAt: null,
      };
      return ctx.reply({ login: "sam-lee", warning: classic ? CLASSIC_WARNING : null });
    },

    async disconnectGithub() {
      store.github = structuredClone(disconnectedGithub);
      return ctx.done();
    },

    async listGithubRepos() {
      if (!store.github.connected) {
        return ctx.fail(409, "github_not_connected", "Connect GitHub first.");
      }
      const repos = githubRepos.repos.map((r) => ({
        ...r,
        repoId:
          store.repos.find((s) => s.github?.owner === r.owner && s.github.name === r.name)?.id ??
          null,
      }));
      return ctx.reply({ ...githubRepos, repos });
    },
  };
}
