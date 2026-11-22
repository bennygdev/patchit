import { emptyBody } from "@patchit/core/api/common";
import {
  type BaselineResponse,
  baselineRequest,
  type CreateIgnoresResponse,
  createIgnoresRequest,
  type DoneResponse,
  doneRequest,
  type ResolutionsResponse,
  resolutionsRequest,
} from "@patchit/core/api/findings";
import { dismissal } from "@patchit/core/findings/ai-suggestion";
import { resolveBaseline, setBaseline } from "@patchit/core/findings/baseline";
import { markable, withDoneMarks, withoutDoneMark } from "@patchit/core/findings/done";
import { createIgnores, ignoreView } from "@patchit/core/findings/ignores";
import { matchesRecord } from "@patchit/core/findings/match";
import { createResolutions, EMPTY_TRIAGE, type TriageFile } from "@patchit/core/findings/triage";
import { z } from "zod";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import { loadRepo } from "../services/reads.ts";
import type { Services } from "../services/services.ts";
import { invalid, NOT_FOUND, notFound, repoParams } from "./fail.ts";
import { findingParams, latestRead } from "./findings.ts";

const ignoreParams = z.strictObject({ repoId: z.uuid(), ignoreId: z.uuid() });
const NEWER = "triage.json was written by a newer patchit, so this one won't change it.";

const notInScan = (fingerprints: readonly string[], missing: readonly string[]) =>
  fingerprints.flatMap((fp, i) =>
    missing.includes(fp)
      ? [{ path: `fingerprints.${i}`, problem: "isn't a finding in this scan" }]
      : [],
  );

// DESIGN.md §16.11: ignores, resolutions, done marks, AI-suggestion dismissals and the baseline
export function triageRoutes(s: Services): ApiRoute[] {
  const now = () => new Date(s.now());
  // Returns null when there was nothing to change, so the route can answer 404
  const change = async (repoId: string, edit: (t: TriageFile) => TriageFile | null) => {
    let changed = false;
    const done = await s.store.triage.update(repoId, (current) => {
      const next = edit(current ?? EMPTY_TRIAGE);
      changed = next !== null;
      return next;
    });
    if (!done.ok) {
      return done.reason === "newer_file"
        ? apiError("invalid_state", NEWER)
        : notFound(NOT_FOUND.repo);
    }
    return changed ? null : notFound("There's nothing like that to remove.");
  };

  return [
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/ignores",
      params: repoParams,
      query: noQuery,
      body: createIgnoresRequest,
      handle: async ({ params, body }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const evaluated = new Map(latest.read.read.findings.map((e) => [e.finding.fingerprint, e]));
        // Confirming an AI suggestion is only for findings that have one now (DESIGN.md §3.11)
        if (
          body.fromAiSuggestion &&
          body.fingerprints.some((fp) => !evaluated.get(fp)?.aiSuggestion)
        ) {
          return apiError("invalid_state", "Only a finding with an AI suggestion can confirm it.");
        }
        const targets = new Map(
          [...evaluated].map(([fp, e]) => [fp, { finding: e.finding, tier: e.tier }]),
        );
        const created = createIgnores(body, targets, now(), s.newId);
        if (!created.ok) return invalid(created.issues);
        const failed = await change(params.repoId, (t) => ({
          ...t,
          ignores: [...t.ignores, ...created.ignores],
        }));
        if (failed !== null) return failed;
        const answer: CreateIgnoresResponse = {
          ignores: created.ignores.map((i) => ignoreView(i, null)),
        };
        return Response.json(answer, { status: 201 });
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/repos/:repoId/ignores/:ignoreId",
      params: ignoreParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const failed = await change(params.repoId, (t) => {
          const ignores = t.ignores.filter((i) => i.id !== params.ignoreId);
          return ignores.length === t.ignores.length ? null : { ...t, ignores };
        });
        return failed ?? c.body(null, 204);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/findings/:fingerprint/dismiss-suggestion",
      params: findingParams,
      query: noQuery,
      body: emptyBody,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const found = latest.read.read.findings.find(
          (e) => e.finding.fingerprint === params.fingerprint,
        );
        if (found === undefined) return notFound(NOT_FOUND.finding);
        const record = latest.data.explanations.get(found.unitId);
        if (found.aiSuggestion === null || record === undefined) {
          return apiError("invalid_state", "This finding has no AI suggestion to dismiss.");
        }
        const dismissed = dismissal(params.fingerprint, record, now());
        const failed = await change(params.repoId, (t) => ({
          ...t,
          dismissedSuggestions: [...t.dismissedSuggestions, dismissed],
        }));
        return failed ?? c.body(null, 204);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/resolutions",
      params: repoParams,
      query: noQuery,
      body: resolutionsRequest,
      handle: async ({ params, body }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const findings = new Map(latest.read.scan.findings.map((f) => [f.fingerprint, f]));
        const made = createResolutions(body.fingerprints, findings, now());
        if (!made.ok) {
          if (made.notFound.length > 0) return invalid(notInScan(body.fingerprints, made.notFound));
          return apiError("invalid_state", "Only findings no longer seen can be marked resolved.");
        }
        const failed = await change(params.repoId, (t) => ({
          ...t,
          resolutions: [...t.resolutions, ...made.resolutions],
        }));
        if (failed !== null) return failed;
        const answer: ResolutionsResponse = {
          resolved: made.resolutions.map((r) => r.fingerprint),
        };
        return Response.json(answer, { status: 201 });
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/repos/:repoId/resolutions/:fingerprint",
      params: findingParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        const finding = latest.ok
          ? latest.read.scan.findings.find((f) => f.fingerprint === params.fingerprint)
          : undefined;
        const failed = await change(params.repoId, (t) => {
          const kept = t.resolutions.filter(
            (r) =>
              r.fingerprint !== params.fingerprint &&
              (finding === undefined || !matchesRecord(finding, r)),
          );
          return kept.length === t.resolutions.length ? null : { ...t, resolutions: kept };
        });
        return failed ?? c.body(null, 204);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/repos/:repoId/done",
      params: repoParams,
      query: noQuery,
      body: doneRequest,
      handle: async ({ params, body }) => {
        const latest = await latestRead(s, params.repoId);
        if (!latest.ok) return latest.response;
        const findings = new Map(latest.read.read.findings.map((e) => [e.finding.fingerprint, e]));
        const made = markable(body.fingerprints, findings);
        if (!made.ok) {
          if (made.notFound.length > 0) return invalid(notInScan(body.fingerprints, made.notFound));
          return apiError("invalid_state", "Only open findings can be marked done.");
        }
        const failed = await change(params.repoId, (t) => ({
          ...t,
          doneMarks: withDoneMarks(t.doneMarks, made.findings, now()),
        }));
        if (failed !== null) return failed;
        const answer: DoneResponse = { marked: made.findings.map((f) => f.fingerprint) };
        return Response.json(answer, { status: 201 });
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/repos/:repoId/done/:fingerprint",
      params: findingParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        const latest = await latestRead(s, params.repoId);
        const finding = latest.ok
          ? latest.read.scan.findings.find((f) => f.fingerprint === params.fingerprint)
          : undefined;
        const failed = await change(params.repoId, (t) => {
          const kept = withoutDoneMark(t.doneMarks, params.fingerprint, finding);
          return kept === null ? null : { ...t, doneMarks: kept };
        });
        return failed ?? c.body(null, 204);
      },
    }),
    writeRoute({
      method: "PUT",
      path: "/api/repos/:repoId/baseline",
      params: repoParams,
      query: noQuery,
      body: baselineRequest,
      handle: async ({ c, params, body }) => {
        const data = await loadRepo(s.store, params.repoId);
        if (data === null) return notFound(NOT_FOUND.repo);
        if (!data.scans.some((scan) => scan.id === body.scanId)) return notFound(NOT_FOUND.scan);
        const made = setBaseline(data.scans, body.scanId, now());
        if (!made.ok) return apiError("invalid_state", made.error);
        const written = await s.store.baselines.put(params.repoId, made.value);
        if (!written.ok) return notFound(NOT_FOUND.repo);
        const baseline = resolveBaseline(data.scans, made.value);
        if (baseline === null) return notFound(NOT_FOUND.scan);
        const answer: BaselineResponse = { baseline };
        return c.json(answer);
      },
    }),
  ];
}
