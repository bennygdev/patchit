import { exportQuery, type StatsResponse } from "@patchit/core/api/stats";
import { exportFindings } from "@patchit/core/export/export";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noQuery, readRoute } from "../http/routes.ts";
import { loadRepo } from "../services/reads.ts";
import type { Services } from "../services/services.ts";
import { countsOf, repoSummaryOf, scanDetailOf } from "../services/views.ts";
import { repoStats } from "../store/stats.ts";
import { NOT_FOUND, notFound, repoParams } from "./fail.ts";
import { latestRead } from "./findings.ts";
import { summaryOf } from "./repos.ts";

// DESIGN.md §15 and §16.17: a file to download, and statistics that never leave the machine
export function exportRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/export",
      params: repoParams,
      query: exportQuery,
      handle: async ({ params, query }) => {
        const latest = await latestRead(s, params.repoId, query.scan);
        if (!latest.ok) return latest.response;
        const { data, read } = latest;
        const repo = (await summaryOf(s, params.repoId)) ?? repoSummaryOf(data, null);
        const made = exportFindings(
          {
            patchitVersion: s.version,
            generatedAt: new Date(s.now()),
            repo,
            scan: scanDetailOf(read.scan, countsOf(read)),
            read: read.read,
            explanations: read.explanations,
          },
          query.format,
        );
        if (!made.ok) {
          s.log(`An export failed its own check: ${made.error}`);
          return apiError(
            "internal_error",
            "The export couldn't be built. The log has the details.",
          );
        }
        const file = made.value;
        return new Response(file.body, {
          status: 200,
          headers: {
            "content-type": file.contentType,
            "content-disposition": file.contentDisposition,
          },
        });
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/stats",
      params: repoParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const data = await loadRepo(s.store, params.repoId);
        if (data === null) return notFound(NOT_FOUND.repo);
        const answer: StatsResponse = repoStats(data.scans, data.triage);
        return c.json(answer);
      },
    }),
  ];
}
