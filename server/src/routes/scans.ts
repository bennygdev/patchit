import { EXPLAIN_MORE_UNITS, isActive } from "@patchit/core/ai/pass/state";
import { emptyBody } from "@patchit/core/api/common";
import {
  aiResumeRequest,
  type ScanDetail,
  type ScanListResponse,
  type ScanResponse,
  type StartScanResponse,
  startScanRequest,
} from "@patchit/core/api/scans";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import { sseResponse, sseText } from "../scans/sse.ts";
import { countOnly, loadRepo, readScan } from "../services/reads.ts";
import type { Services } from "../services/services.ts";
import { countsOf, scanDetailOf, scanSummaryOf } from "../services/views.ts";
import { NOT_FOUND, notFound, repoParams, scanParams } from "./fail.ts";

const NOT_DONE = "Only a finished scan has an AI pass.";

async function storedDetail(s: Services, scanId: string): Promise<ScanDetail | null> {
  const repoId = await s.store.scans.locate(scanId);
  const data = repoId === null ? null : await loadRepo(s.store, repoId);
  const scan = data?.scans.find((x) => x.id === scanId);
  if (data === null || scan === undefined) return null;
  const plain = countOnly(s.reads);
  const counts = scan.status === "done" ? countsOf(await readScan(data, scan, plain)) : null;
  return scanDetailOf(scan, counts);
}

// DESIGN.md §16.9 and §16.10
export function scanRoutes(s: Services): ApiRoute[] {
  const doneRef = async (scanId: string) => {
    const detail = await storedDetail(s, scanId);
    if (detail === null) return { ok: false as const, response: notFound(NOT_FOUND.scan) };
    if (detail.status !== "done") {
      return { ok: false as const, response: apiError("invalid_state", NOT_DONE) };
    }
    return { ok: true as const, ref: { repoId: detail.repoId, scanId } };
  };
  return [
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/scans",
      params: repoParams,
      query: noQuery,
      body: startScanRequest,
      handle: async ({ params, body }) => {
        const queued = await s.scans.enqueueScan(params.repoId, body);
        if (!queued.ok) return apiError(queued.reason, queued.message);
        const answer: StartScanResponse = { scanId: queued.scanId };
        return Response.json(answer, { status: 202 });
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/scans",
      params: repoParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const data = await loadRepo(s.store, params.repoId);
        if (data === null) return notFound(NOT_FOUND.repo);
        const plain = countOnly(s.reads);
        const scans = [];
        for (const scan of data.scans) {
          const live = s.events.live(scan.id);
          const counts =
            scan.status === "done" ? countsOf(await readScan(data, scan, plain)) : null;
          scans.push(
            scanSummaryOf(live === null ? scan : { ...scan, status: live.status }, counts),
          );
        }
        const answer: ScanListResponse = { scans };
        return c.json(answer);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/scans/:scanId",
      params: scanParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const scan = s.events.live(params.scanId) ?? (await storedDetail(s, params.scanId));
        if (scan === null) return notFound(NOT_FOUND.scan);
        const answer: ScanResponse = { scan };
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/scans/:scanId/cancel",
      params: scanParams,
      query: noQuery,
      body: emptyBody,
      handle: async ({ c, params }) => {
        const cancelled = await s.scans.cancel(params.scanId);
        if (cancelled === "not_found") return notFound(NOT_FOUND.scan);
        if (cancelled === "finished") {
          return apiError("invalid_state", "This scan has already finished.");
        }
        return c.body(null, 202);
      },
    }),
    // A scan that's queued, running or still explaining is followed; any other gets its end
    readRoute({
      method: "GET",
      path: "/api/scans/:scanId/events",
      params: scanParams,
      query: noQuery,
      handle: async ({ params }) => {
        const { scanId } = params;
        if (s.events.live(scanId) === null) {
          const detail = await storedDetail(s, scanId);
          if (detail === null) return notFound(NOT_FOUND.scan);
          const pass = s.ai.runner.status({ repoId: detail.repoId, scanId });
          if (pass === null || !isActive(pass)) return sseText(s.events.finished(detail));
          await s.ai.follow({ repoId: detail.repoId, scanId });
        }
        return sseResponse((subscriber) => {
          const detach = s.events.subscribe(scanId, subscriber);
          if (detach === null) subscriber.close();
          return detach;
        });
      },
    }),
    // DESIGN.md §10.7: "Explain the rest" raises the cap 50 at a time, then the pass goes on
    writeRoute({
      method: "POST",
      path: "/api/scans/:scanId/ai/resume",
      params: scanParams,
      query: noQuery,
      body: aiResumeRequest,
      handle: async ({ c, params, body }) => {
        const found = await doneRef(params.scanId);
        if (!found.ok) return found.response;
        const { ref } = found;
        let state = null;
        for (let added = 0; added < body.extraUnits; added += EXPLAIN_MORE_UNITS) {
          state = await s.ai.runner.explainMore(ref);
        }
        if (state === null || (!isActive(state) && state.state !== "done")) {
          await s.ai.runner.resume(ref);
        }
        return c.body(null, 202);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/scans/:scanId/ai/stop",
      params: scanParams,
      query: noQuery,
      body: emptyBody,
      handle: async ({ c, params }) => {
        const found = await doneRef(params.scanId);
        if (!found.ok) return found.response;
        await s.ai.runner.stop(found.ref);
        return c.body(null, 202);
      },
    }),
  ];
}
