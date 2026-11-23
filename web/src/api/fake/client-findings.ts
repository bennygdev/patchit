import type { FindingDetail } from "@patchit/core/api/finding-detail";
import { BATCH_UNITS_PER_PART } from "@patchit/core/api/prompts";
import type { Ignore } from "@patchit/core/api/triage";
import { tabOf } from "../../lib/findings.ts";
import type { ApiClient } from "../client.ts";
import type { FakeContext } from "./client.ts";
import { fallbackExtra, findingExtras } from "./details.ts";
import { buildPrompt } from "./prompts.ts";
import { rerank } from "./store.ts";

type FindingMethods = Pick<
  ApiClient,
  | "listFindings"
  | "getFinding"
  | "createIgnores"
  | "deleteIgnore"
  | "dismissSuggestion"
  | "resolve"
  | "unresolve"
  | "markDone"
  | "unmarkDone"
  | "setBaseline"
  | "getPrompt"
  | "batchPrompts"
>;

const BATCH_HEADER =
  "Work through the units below one at a time, in order. Finish each unit's checks and report before you start the next.";

export function findingsApi(ctx: FakeContext): FindingMethods {
  const { store } = ctx;
  const findingsOf = (repoId: string) => store.findings.get(repoId) ?? [];
  const repoOf = (repoId: string) => store.repos.find((r) => r.id === repoId);

  const promptFor = (repoId: string, unitId: string) => {
    const unit = (store.units.get(repoId) ?? []).find((u) => u.unitId === unitId);
    const repo = repoOf(repoId);
    if (!unit || !repo) return null;
    const findings = findingsOf(repoId)
      .filter((f) => unit.fingerprints.includes(f.fingerprint))
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
    const date = (repo.lastScan?.startedAt ?? "").slice(0, 10);
    const configs = repo.lastScan ? store.details.get(repo.lastScan.id)?.repoConfigs : [];
    const source = { kind: repo.kind, hasConfigs: (configs ?? []).length > 0 };
    const markdown = buildPrompt(
      source,
      repo.label,
      date,
      unit,
      findings,
      store.explanations.get(unitId) ?? null,
    );
    return { unit, markdown, findingCount: findings.length };
  };

  return {
    async listFindings(repoId) {
      const repo = repoOf(repoId);
      if (!repo?.lastScan)
        return ctx.fail(404, "not_found", "This repository hasn't been scanned.");
      const findings = findingsOf(repoId);
      const count = (tab: string) => findings.filter((f) => tabOf(f) === tab).length;
      return ctx.reply({
        scan: repo.lastScan,
        previousScanId:
          store.scans.find(
            (s) => s.repoId === repoId && s.id !== repo.lastScan?.id && s.status === "done",
          )?.id ?? null,
        baseline: repo.baseline,
        counts: {
          open: count("open"),
          ignored: count("ignored"),
          suppressed: count("suppressed"),
          fixed: count("fixed"),
          provisionallyIgnored: findings.filter((f) => tabOf(f) === "open" && f.aiSuggestion)
            .length,
        },
        threatAvailable: { kev: true, epss: true },
        findings,
        units: store.units.get(repoId) ?? [],
      });
    },

    async getFinding(repoId, fingerprint) {
      const finding = findingsOf(repoId).find((f) => f.fingerprint === fingerprint);
      if (!finding) return ctx.fail(404, "not_found", "That finding isn't in this repository.");
      const unit = (store.units.get(repoId) ?? []).find((u) => u.unitId === finding.unitId) ?? {
        unitId: finding.unitId,
        key: `${finding.kind === "package" ? "package" : "file"}:${finding.location.path}`,
        kind: finding.kind === "package" ? "package" : "file",
        title: finding.title,
        rank: null,
        fingerprints: [finding.fingerprint],
        targets: [],
        explanation: { state: "none", provider: null, model: null, createdAt: null },
      };
      const ruleId = finding.secret?.ruleId ?? finding.workflow?.ruleId ?? "";
      const extra =
        findingExtras[fingerprint] ?? fallbackExtra(finding.location.path, finding.kind, ruleId);
      const history = store.scans
        .filter((s) => s.repoId === repoId && s.status === "done")
        .slice(0, 50)
        .map((s) => ({
          scanId: s.id,
          at: s.startedAt,
          observed: s.startedAt >= finding.firstSeenAt && s.startedAt <= finding.lastSeenAt,
        }));
      const detail: FindingDetail = {
        ...finding,
        ...extra,
        history,
        unit,
        explanation: store.explanations.get(finding.unitId) ?? null,
      };
      return ctx.reply({ finding: detail });
    },

    async createIgnores(repoId, body) {
      const created: Ignore[] = [];
      for (const f of findingsOf(repoId)) {
        if (!body.fingerprints.includes(f.fingerprint)) continue;
        const ignore: Ignore = {
          id: crypto.randomUUID(),
          fingerprint: f.fingerprint,
          reason: body.reason,
          justification: body.justification,
          comment: body.comment,
          expiry: body.expiry,
          createdAt: new Date().toISOString(),
          fromAiSuggestion: body.fromAiSuggestion,
          tierAtIgnore: f.tier,
          active: true,
          lapsedBecause: null,
        };
        Object.assign(f, { triage: "ignored", ignore, aiSuggestion: null, done: null });
        created.push(ignore);
      }
      rerank(store, repoId);
      return ctx.reply({ ignores: created });
    },

    async deleteIgnore(repoId, ignoreId) {
      const f = findingsOf(repoId).find((x) => x.ignore?.id === ignoreId);
      if (!f) return ctx.fail(404, "not_found", "That ignore was already removed.");
      Object.assign(f, { triage: "open", ignore: null });
      rerank(store, repoId);
      return ctx.done();
    },

    async dismissSuggestion(repoId, fingerprint) {
      const f = findingsOf(repoId).find((x) => x.fingerprint === fingerprint);
      if (f) f.aiSuggestion = null;
      return ctx.done();
    },

    async resolve(repoId, fingerprints) {
      const resolved: string[] = [];
      for (const f of findingsOf(repoId)) {
        if (fingerprints.includes(f.fingerprint) && f.lifecycle === "not_observed") {
          f.lifecycle = "resolved";
          resolved.push(f.fingerprint);
        }
      }
      return ctx.reply({ resolved });
    },

    async unresolve(repoId, fingerprint) {
      const f = findingsOf(repoId).find((x) => x.fingerprint === fingerprint);
      if (f?.lifecycle === "resolved") f.lifecycle = "not_observed";
      return ctx.done();
    },

    // DESIGN.md §16.11: only Open-tab findings take a mark, and a new one waits for a scan
    async markDone(repoId, fingerprints) {
      const findings = fingerprints.map((fp) =>
        findingsOf(repoId).find((f) => f.fingerprint === fp),
      );
      if (findings.some((f) => f === undefined)) {
        return ctx.fail(400, "invalid_request", "That finding isn't in this scan.");
      }
      const chosen = findings.filter((f) => f !== undefined);
      if (chosen.some((f) => tabOf(f) !== "open")) {
        return ctx.fail(422, "invalid_state", "Only open findings can be marked done.");
      }
      const markedAt = new Date().toISOString();
      for (const f of chosen) f.done = { markedAt, state: "waiting" };
      return ctx.reply({ marked: [...new Set(chosen.map((f) => f.fingerprint))] });
    },

    async unmarkDone(repoId, fingerprint) {
      const f = findingsOf(repoId).find((x) => x.fingerprint === fingerprint);
      if (!f?.done) return ctx.fail(404, "not_found", "There's nothing like that to remove.");
      f.done = null;
      return ctx.done();
    },

    async setBaseline(repoId, scanId) {
      const repo = repoOf(repoId);
      if (!repo) return ctx.fail(404, "not_found", "That repository isn't saved any more.");
      const first = store.scans.filter((s) => s.repoId === repoId && s.status === "done").at(-1);
      repo.baseline = {
        scanId,
        setAt: new Date().toISOString(),
        isFirstScan: first?.id === scanId,
      };
      return ctx.reply({ baseline: repo.baseline });
    },

    async getPrompt(repoId, unitId) {
      const prompt = promptFor(repoId, unitId);
      if (!prompt) return ctx.fail(404, "not_found", "That unit has no open findings now.");
      store.lastPromptUnitId = unitId;
      return ctx.reply({
        unitId,
        markdown: prompt.markdown,
        findingCount: prompt.findingCount,
        cut: [],
      });
    },

    // DESIGN.md §9.9: rank order, at most 20 units a part
    async batchPrompts(repoId, body) {
      const units = store.units.get(repoId) ?? [];
      const chosen = "all" in body ? units : units.filter((u) => body.unitIds.includes(u.unitId));
      const parts = [];
      for (let i = 0; i < chosen.length; i += BATCH_UNITS_PER_PART) {
        const slice = chosen.slice(i, i + BATCH_UNITS_PER_PART);
        const prompts = slice.map((u) => promptFor(repoId, u.unitId)?.markdown ?? "");
        parts.push({
          index: parts.length,
          unitIds: slice.map((u) => u.unitId),
          markdown: `${BATCH_HEADER}\n\n${prompts.join("\n---\n\n")}`,
        });
      }
      return ctx.reply({ parts, unitCount: chosen.length });
    },
  };
}
