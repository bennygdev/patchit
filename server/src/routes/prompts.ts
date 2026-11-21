import { unitId } from "@patchit/core/api/common";
import { batchPromptRequest, type PromptResponse } from "@patchit/core/api/prompts";
import { type BuiltPrompt, buildBatch } from "@patchit/core/prompts/batch";
import { buildUnitPrompt } from "@patchit/core/prompts/prompt";
import { z } from "zod";
import { type ApiRoute, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { invalid, NOT_FOUND, notFound } from "./fail.ts";
import { latestRead } from "./findings.ts";

export const unitParams = z.strictObject({ repoId: z.uuid(), unitId });

// DESIGN.md §16.12: built on request from the newest finished scan, never stored
export function promptRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/prompts/:unitId",
      params: unitParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const input = latest.read.inputs.get(params.unitId);
        if (input === undefined) return notFound(NOT_FOUND.unit);
        const answer: PromptResponse = buildUnitPrompt(input);
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/prompts/batch",
      params: z.strictObject({ repoId: z.uuid() }),
      query: noQuery,
      body: batchPromptRequest,
      handle: async ({ c, params, body }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const { inputs, read } = latest.read;
        const wanted = "all" in body ? read.units.map((u) => u.unitId) : [...new Set(body.unitIds)];
        const missing = wanted.flatMap((id, i) =>
          inputs.has(id)
            ? []
            : [{ path: `unitIds.${i}`, problem: "isn't a unit of the latest scan" }],
        );
        if (missing.length > 0) return invalid(missing);
        const built: BuiltPrompt[] = wanted.flatMap((id) => {
          const input = inputs.get(id);
          const unit = read.units.find((u) => u.unitId === id);
          if (input === undefined || unit === undefined) return [];
          return [{ unitId: id, rank: unit.rank, markdown: buildUnitPrompt(input).markdown }];
        });
        return c.json(buildBatch(built));
      },
    }),
  ];
}
