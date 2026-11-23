import { fingerprint } from "@patchit/core/api/common";
import type { FindingResponse } from "@patchit/core/api/finding-detail";
import { type FindingsResponse, findingsQuery } from "@patchit/core/api/findings";
import { toFindingView } from "@patchit/core/findings/view";
import { z } from "zod";
import { type ApiRoute, noQuery, readRoute } from "../http/routes.ts";
import { findingDetailOf } from "../services/detail.ts";
import { latestDone, loadRepo, type RepoData, readScan, type ScanRead } from "../services/reads.ts";
import type { Services } from "../services/services.ts";
import { countsOf, scanSummaryOf, unitViewOf } from "../services/views.ts";
import { NOT_FOUND, notFound, repoParams } from "./fail.ts";

export const findingParams = z.strictObject({ repoId: z.uuid(), fingerprint });

export type Latest =
  | { ok: true; data: RepoData; read: ScanRead }
  | { ok: false; response: Response };

// Triage, prompts and the detail work on the newest finished scan
export async function latestRead(s: Services, repoId: string, scanId = "latest"): Promise<Latest> {
  const data = await loadRepo(s.store, repoId);
  if (data === null) return { ok: false, response: notFound(NOT_FOUND.repo) };
  const scan =
    scanId === "latest" ? latestDone(data) : (data.scans.find((x) => x.id === scanId) ?? null);
  if (scan === null) {
    return {
      ok: false,
      response: notFound(scanId === "latest" ? NOT_FOUND.noScan : NOT_FOUND.scan),
    };
  }
  return { ok: true, data, read: await readScan(data, scan, s.reads) };
}

// DESIGN.md §16.11: every finding of the scan in every tab; the web filters and groups
export function findingRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/findings",
      params: repoParams,
      query: findingsQuery,
      handle: async ({ c, params, query }) => {
        const latest = await latestRead(s, params.repoId, query.scan);
        if (!latest.ok) return latest.response;
        const { read } = latest;
        const { scan } = read;
        const answer: FindingsResponse = {
          scan: scanSummaryOf(scan, countsOf(read)),
          previousScanId: read.previousScanId,
          baseline: read.baseline,
          counts: read.read.counts,
          threatAvailable: read.read.threatAvailable,
          findings: read.read.findings.map(toFindingView),
          units: read.read.units.map((u) =>
            unitViewOf(u, scan, read.explanations.get(u.unitId) ?? null),
          ),
        };
        return c.json(answer);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/findings/:fingerprint",
      params: findingParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const found = latest.read.read.findings.find(
          (e) => e.finding.fingerprint === params.fingerprint,
        );
        if (found === undefined) return notFound(NOT_FOUND.finding);
        const answer: FindingResponse = {
          finding: findingDetailOf(found, latest.data, latest.read),
        };
        return c.json(answer);
      },
    }),
  ];
}
