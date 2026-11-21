import type { ApiClient } from "../client.ts";
import { resultsApi } from "./client-results.ts";
import { sourcesApi } from "./client-sources.ts";
import { systemApi } from "./client-system.ts";
import type { EventSourceLike } from "./events.ts";
import { type BugReport, createRequester, type Transport } from "./request.ts";

export type HttpDeps = Omit<Transport, "reportBug"> & {
  readonly openEvents: (url: string) => EventSourceLike;
  readonly reportBug?: (bug: BugReport) => void;
  readonly wait?: (ms: number, run: () => void) => () => void;
};

function logBug(bug: BugReport): void {
  console.error(`patchit: unexpected answer from ${bug.route} (${bug.status})`, bug.issues);
}

function wait(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

// The real client: one same-origin fetch per route of DESIGN.md §16, checked with its schema
export function createHttpClient(deps: HttpDeps): ApiClient {
  const reportBug = deps.reportBug ?? logBug;
  const requester = createRequester({ fetch: deps.fetch, report: deps.report, reportBug });
  const events = { open: deps.openEvents, reportBug, wait: deps.wait ?? wait };
  return {
    ...sourcesApi(requester),
    ...resultsApi(requester, events),
    ...systemApi(requester),
  };
}
