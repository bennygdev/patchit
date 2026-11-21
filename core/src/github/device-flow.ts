import { setTimeout as delay } from "node:timers/promises";
import type { ApiErrorBody } from "../api/errors.ts";
import type { DeviceFlowStart, DeviceFlowState, DeviceFlowStatus } from "../api/github.ts";
import type { GithubAuth } from "./auth.ts";
import { failure, type GithubFailure, MESSAGES } from "./failures.ts";
import { pollAccessToken, requestDeviceCode, type TokenGrant } from "./oauth.ts";
import type { GithubUser } from "./repos.ts";
import { errorText } from "./scrub.ts";

// DESIGN.md §11.4: GitHub's defaults, and slow_down adds 5 seconds
export const DEFAULT_INTERVAL_SECONDS = 5;
export const SLOW_DOWN_SECONDS = 5;
export const MAX_INTERVAL_SECONDS = 600;
export const MAX_MISSED_POLLS = 5;
const KEPT_FLOWS = 4;

export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export type DeviceFlowDeps = {
  readonly oauthFetch: typeof fetch;
  readonly auth: GithubAuth;
  readonly getUser: () => Promise<{ ok: true; user: GithubUser } | GithubFailure>;
  readonly clientId: () => string | null;
  readonly now: () => number;
  readonly sleep: Sleep;
  readonly newId: () => string;
  readonly onConnected?: (login: string | null) => void | Promise<void>;
  readonly log?: (line: string) => void;
};

export type DeviceFlows = {
  readonly start: () => Promise<{ ok: true; flow: DeviceFlowStart } | GithubFailure>;
  readonly status: (flowId: string) => DeviceFlowStatus | null;
  readonly cancel: (flowId: string) => boolean;
  readonly settled: (flowId: string) => Promise<void>;
};

type Flow = {
  readonly id: string;
  readonly expiresAtMs: number;
  readonly controller: AbortController;
  state: DeviceFlowState;
  login: string | null;
  error: ApiErrorBody | null;
  done: Promise<void>;
};

export const realSleep: Sleep = async (ms, signal) => {
  await delay(ms, undefined, { signal, ref: false }).catch(() => undefined);
};

// Never faster than GitHub asks: slow_down adds 5 s, or takes GitHub's interval if larger
export function slowerInterval(current: number, given: number | null): number {
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(current + SLOW_DOWN_SECONDS, given ?? 0));
}

function firstInterval(given: number | null): number {
  return Math.min(MAX_INTERVAL_SECONDS, Math.max(DEFAULT_INTERVAL_SECONDS, given ?? 0));
}

export function createDeviceFlows(deps: DeviceFlowDeps): DeviceFlows {
  const flows = new Map<string, Flow>();
  let current: Flow | null = null;

  function settle(flow: Flow, state: DeviceFlowState, error: ApiErrorBody | null = null): void {
    if (flow.state !== "pending") return;
    flow.state = state;
    flow.error = error;
  }

  function cancelCurrent(): void {
    if (current === null) return;
    settle(current, "cancelled");
    current.controller.abort();
    current = null;
  }

  async function finish(flow: Flow, grant: TokenGrant): Promise<void> {
    const saved = await deps.auth.saveGrant(grant);
    if (!saved.ok) {
      return settle(flow, "failed", { code: "key_store_unavailable", message: saved.message });
    }
    const user = await deps.getUser();
    flow.login = user.ok ? user.user.login : null;
    settle(flow, "connected");
    try {
      await deps.onConnected?.(flow.login);
    } catch {
      // A failing callback mustn't undo a sign-in that's already saved
    }
  }

  // DESIGN.md §11.4: the device code lives only here, never in a status or a message
  async function run(flow: Flow, clientId: string, deviceCode: string, interval: number) {
    const { signal } = flow.controller;
    let wait = interval;
    let missed = 0;
    try {
      for (;;) {
        await deps.sleep(wait * 1000, signal);
        if (signal.aborted || flow.state !== "pending") return;
        if (deps.now() >= flow.expiresAtMs) return settle(flow, "expired");
        const answer = await pollAccessToken(deps.oauthFetch, clientId, deviceCode);
        if (signal.aborted || flow.state !== "pending") return;
        switch (answer.kind) {
          case "pending":
            missed = 0;
            break;
          case "slow_down":
            wait = slowerInterval(wait, answer.interval);
            break;
          case "expired":
          case "denied":
            return settle(flow, answer.kind);
          case "failed":
            return settle(flow, "failed", { code: answer.code, message: answer.message });
          case "unreachable":
            missed += 1;
            if (missed >= MAX_MISSED_POLLS) {
              return settle(flow, "failed", {
                code: "upstream_error",
                message: answer.failure.message,
              });
            }
            break;
          case "granted":
            return await finish(flow, answer.grant);
        }
      }
    } catch (error) {
      const message = "The GitHub sign-in stopped unexpectedly. Start again.";
      settle(flow, "failed", { code: "internal_error", message });
      deps.log?.(`GitHub device flow failed: ${errorText(error, [deviceCode])}`);
    }
  }

  function keepRecent(): void {
    for (const id of flows.keys()) {
      if (flows.size <= KEPT_FLOWS) return;
      flows.delete(id);
    }
  }

  return {
    async start() {
      const clientId = deps.clientId();
      if (clientId === null) return failure("github_app_not_configured", MESSAGES.notConfigured);
      if (!(await deps.auth.canStore())) {
        return failure("store_unavailable", MESSAGES.storeUnavailable);
      }
      cancelCurrent();
      const code = await requestDeviceCode(deps.oauthFetch, clientId);
      if (!code.ok) return code;
      // A start that raced this one is cancelled too: the newest flow wins
      cancelCurrent();
      const interval = firstInterval(code.interval);
      const flow: Flow = {
        id: deps.newId(),
        expiresAtMs: deps.now() + code.expiresIn * 1000,
        controller: new AbortController(),
        state: "pending",
        login: null,
        error: null,
        done: Promise.resolve(),
      };
      flows.set(flow.id, flow);
      current = flow;
      keepRecent();
      flow.done = run(flow, clientId, code.deviceCode, interval);
      const expiresAt = new Date(flow.expiresAtMs).toISOString();
      const started = {
        flowId: flow.id,
        userCode: code.userCode,
        verificationUri: code.verificationUri,
        expiresAt,
        intervalSeconds: interval,
      };
      return { ok: true, flow: started };
    },
    status(flowId) {
      const flow = flows.get(flowId);
      if (flow === undefined) return null;
      const expiresAt = new Date(flow.expiresAtMs).toISOString();
      return { state: flow.state, expiresAt, login: flow.login, error: flow.error };
    },
    cancel(flowId) {
      const flow = flows.get(flowId);
      if (flow === undefined) return false;
      if (flow === current) cancelCurrent();
      return true;
    },
    settled(flowId) {
      return flows.get(flowId)?.done ?? Promise.resolve();
    },
  };
}
