import type { ApiClient } from "../client.ts";
import type { FakeContext } from "./client.ts";
import { getScenario } from "./scenario.ts";
import { connectedGithub, disconnectedGithub, githubRepos } from "./system.ts";

type GithubMethods = Pick<
  ApiClient,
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
const CLASSIC_WARNING =
  "This is a classic token, which can reach every repository your account can. A fine-grained token with Contents read on the repositories you pick is safer.";

// The GitHub connection: device sign-in, a pasted token and the repositories it can see
export function githubApi(ctx: FakeContext): GithubMethods {
  const { store } = ctx;

  return {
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
