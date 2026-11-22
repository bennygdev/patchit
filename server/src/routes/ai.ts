import { keepOrReplace, toExplanation } from "@patchit/core/ai/explanations";
import {
  consentRequest,
  type ExplainResponse,
  type ExplanationResponse,
  explainRequest,
  type ModelsResponse,
  type PreviewResponse,
  type ProvidersResponse,
  previewRequest,
} from "@patchit/core/api/ai";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { aiError, NOT_FOUND, notFound } from "./fail.ts";
import { latestRead } from "./findings.ts";
import { unitParams } from "./prompts.ts";

// DESIGN.md §16.13 (default): a manual explanation waits this long for the provider
export const EXPLAIN_TIMEOUT_MS = 120_000;

// DESIGN.md §16.13 and §10.6: nothing is sent without the user's OK on the exact preview
export function aiRoutes(s: Services): ApiRoute[] {
  const { service, runner } = s.ai;
  const inputOf = async (repoId: string, unitId: string) => {
    const latest = await latestRead(s, repoId);
    if (!latest.ok) return latest;
    const input = latest.read.inputs.get(unitId);
    if (input === undefined) return { ok: false as const, response: notFound(NOT_FOUND.unit) };
    return { ok: true as const, input, latest };
  };
  return [
    readRoute({
      method: "GET",
      path: "/api/ai/providers",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const answer: ProvidersResponse = { providers: await service.providers() };
        return c.json(answer);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/ai/models",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const listed = await service.models(c.req.raw.signal);
        if (!listed.ok) return aiError(listed);
        const answer: ModelsResponse = listed.value;
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/ai/preview",
      params: noParams,
      query: noQuery,
      body: previewRequest,
      handle: async ({ c, body }) => {
        const found = await inputOf(body.repoId, body.unitId);
        if (!found.ok) return found.response;
        const previewed = await service.preview(found.input);
        if (!previewed.ok) return aiError(previewed);
        const answer: PreviewResponse = previewed.value;
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/ai/consent",
      params: noParams,
      query: noQuery,
      body: consentRequest,
      handle: async ({ c, body }) => {
        const granted = await service.grant(body);
        if (!granted.ok) return aiError(granted);
        const consents = granted.value;
        const written = await s.settings.update((f) => ({ ...f, ai: { ...f.ai, consents } }));
        if (!written.ok) return apiError("invalid_state", written.message);
        await runner.consentGranted();
        return c.body(null, 204);
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/ai/consent",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const written = await s.settings.update((f) => ({ ...f, ai: { ...f.ai, consents: [] } }));
        if (!written.ok) return apiError("invalid_state", written.message);
        return c.body(null, 204);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/ai/explain",
      params: noParams,
      query: noQuery,
      body: explainRequest,
      handle: async ({ c, body }) => {
        const found = await inputOf(body.repoId, body.unitId);
        if (!found.ok) return found.response;
        const previous = found.latest.data.explanations.get(body.unitId) ?? null;
        const signal = AbortSignal.any([c.req.raw.signal, AbortSignal.timeout(EXPLAIN_TIMEOUT_MS)]);
        const explained = await service.explain(found.input, previous, {
          regenerate: body.regenerate,
          signal,
        });
        if (!explained.ok) return aiError(explained);
        const fresh = explained.value.record;
        const record = keepOrReplace(previous, fresh);
        // A bad answer keeps the last good explanation, and the caller still hears why
        if (record !== fresh && fresh.error) return apiError("upstream_error", fresh.error.message);
        const written = await s.store.explanations.putUnit(body.repoId, body.unitId, record);
        if (!written.ok) return notFound(NOT_FOUND.repo);
        const answer: ExplainResponse = {
          explanation: toExplanation(body.unitId, record, fresh.inputHash),
        };
        return c.json(answer);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/repos/:repoId/explanations/:unitId",
      params: unitParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const record = latest.data.explanations.get(params.unitId);
        const explanation = latest.read.explanations.get(params.unitId);
        if (record === undefined || explanation === undefined) {
          return notFound("This unit has no AI explanation yet.");
        }
        const answer: ExplanationResponse = {
          explanation,
          sentPayload: record.sentPayload,
          sentSystemPromptVersion: record.sentSystemPromptVersion,
        };
        return c.json(answer);
      },
    }),
  ];
}
