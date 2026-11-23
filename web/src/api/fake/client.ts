import type { ErrorCode, ErrorDetail } from "@patchit/core/api/errors";
import type { ApiClient, ApiFailure, ApiResult, Done } from "../client.ts";
import { aiApi } from "./client-ai.ts";
import { findingsApi } from "./client-findings.ts";
import { githubApi } from "./client-github.ts";
import { scansApi } from "./client-scans.ts";
import { sourcesApi } from "./client-sources.ts";
import { systemApi } from "./client-system.ts";
import { getScenario, subscribeScenario } from "./scenario.ts";
import { applyAiOutcome, createStore, type Store } from "./store.ts";
import { disconnectedGithub } from "./system.ts";

export type FakeOptions = { delayMs: number; tickMs: number };

// What every part of the fake client shares
export type FakeContext = {
  store: Store;
  options: FakeOptions;
  reply<T>(data: T): Promise<ApiResult<T>>;
  done(): Promise<Done>;
  fail<T>(
    status: number,
    code: ErrorCode,
    message: string,
    details?: ErrorDetail[],
  ): Promise<ApiResult<T>>;
};

// The prototype's API: in-memory state behind the same interface the real client will have
export function createFakeClient(options: FakeOptions = { delayMs: 250, tickMs: 100 }): ApiClient {
  const store = createStore();
  applyAiOutcome(store, getScenario().ai);
  let last = getScenario();
  subscribeScenario(() => {
    const next = getScenario();
    if (next.ai !== last.ai) applyAiOutcome(store, next.ai);
    // A first run has no GitHub connection either, so the device flow is one click away
    if (next.firstRun && !last.firstRun) store.github = structuredClone(disconnectedGithub);
    last = next;
  });

  const wait = () => new Promise((resolve) => setTimeout(resolve, options.delayMs));
  const context: FakeContext = {
    store,
    options,
    async reply(data) {
      await wait();
      return { ok: true, data: structuredClone(data) };
    },
    async done() {
      await wait();
      return { ok: true, data: null };
    },
    async fail(status, code, message, details = []) {
      await wait();
      const failure: ApiFailure = { status, error: { code, message, details } };
      return { ok: false, failure };
    },
  };

  const scans = scansApi(context);
  return {
    ...sourcesApi(context, scans.scanUpload),
    ...githubApi(context),
    ...scans.api,
    ...findingsApi(context),
    ...aiApi(context, scans.resumeWaiting),
    ...systemApi(context),
  };
}
