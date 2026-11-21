import type { Explanation } from "@patchit/core/api/ai";
import type { ApiClient } from "../client.ts";
import { freshOutputs, models, providers, SYSTEM_PROMPT_VERSION, systemPrompt } from "./ai.ts";
import type { FakeContext } from "./client.ts";
import { buildPayload } from "./payload.ts";
import { consentNeeded, rerank, trainsOnInput } from "./store.ts";

type AiMethods = Pick<
  ApiClient,
  | "listProviders"
  | "listModels"
  | "previewAi"
  | "grantConsent"
  | "revokeConsent"
  | "explain"
  | "getExplanation"
>;

const EXPLAIN_MS = 1600;

export function aiApi(ctx: FakeContext, resumeWaiting: () => void): AiMethods {
  const { store } = ctx;
  const providerOf = () => providers.find((p) => p.id === store.settings.ai.provider);
  const keyMissing = () => {
    const p = providerOf();
    return Boolean(p?.needsKey && !store.keys.find((k) => k.name === p.keyName)?.set);
  };
  const unitOf = (repoId: string, unitId: string) =>
    (store.units.get(repoId) ?? []).find((u) => u.unitId === unitId);
  const payloadOf = (repoId: string, unitId: string) => {
    const unit = unitOf(repoId, unitId);
    if (!unit) return null;
    return buildPayload(unit, store.findings.get(repoId) ?? [], trainsOnInput(store.settings));
  };

  return {
    listProviders: () => ctx.reply({ providers }),

    async listModels() {
      const provider = store.settings.ai.provider;
      if (!provider) return ctx.fail(409, "provider_not_configured", "Choose a provider first.");
      if (keyMissing()) return ctx.fail(409, "key_missing", "Set this provider's key first.");
      return ctx.reply({ models: models[provider] });
    },

    async previewAi({ repoId, unitId }) {
      const p = providerOf();
      const { model, baseUrl } = store.settings.ai;
      const payload = payloadOf(repoId, unitId);
      if (!p || !model || !baseUrl) {
        return ctx.fail(409, "provider_not_configured", "Choose a provider in Settings first.");
      }
      if (!payload) return ctx.fail(404, "not_found", "That unit has no open findings now.");
      return ctx.reply({
        provider: p.id,
        model,
        baseUrl,
        trainsOnInput: trainsOnInput(store.settings),
        consentNeeded: consentNeeded(store.settings),
        notice: p.notice,
        system: systemPrompt,
        payload,
        chars: payload.length,
      });
    },

    // The consent key is provider, base URL and trains-on-input (DESIGN.md §10.6)
    async grantConsent(body) {
      const { ai } = store.settings;
      const trains = trainsOnInput(store.settings);
      if (
        body.provider !== ai.provider ||
        body.baseUrl !== ai.baseUrl ||
        body.trainsOnInput !== trains
      ) {
        return ctx.fail(409, "consent_mismatch", "Settings changed since the preview. Look again.");
      }
      ai.consents.push({ ...body, grantedAt: new Date().toISOString() });
      resumeWaiting();
      return ctx.done();
    },

    async revokeConsent() {
      store.settings.ai.consents = [];
      return ctx.done();
    },

    async explain({ repoId, unitId }) {
      const p = providerOf();
      const model = store.settings.ai.model;
      if (!p || !model) return ctx.fail(409, "provider_not_configured", "Choose a provider first.");
      if (keyMissing()) return ctx.fail(409, "key_missing", "Set this provider's key first.");
      if (consentNeeded(store.settings)) {
        return ctx.fail(409, "consent_required", "Look at what will be sent first.");
      }
      await new Promise((resolve) => setTimeout(resolve, EXPLAIN_MS));
      const unit = unitOf(repoId, unitId);
      if (!unit) return ctx.fail(404, "not_found", "That unit has no open findings now.");
      const previous = store.explanations.get(unitId);
      const createdAt = new Date().toISOString();
      const base = {
        unitId,
        provider: p.id,
        model,
        createdAt,
        trainsOnInput: trainsOnInput(store.settings),
      };
      const explanation: Explanation = unit.targets.some((t) => t.kind === "remove")
        ? {
            ...base,
            state: "declined",
            output: null,
            error: null,
            declined: previous?.declined ?? {
              category: "cyber",
              message:
                "This model declined (cyber). Try another model, or copy the fix prompt into your own agent.",
            },
          }
        : {
            ...base,
            state: "current",
            declined: null,
            error: null,
            output: previous?.output ??
              freshOutputs[unitId] ?? {
                summary: `${unit.title}: the findings in this unit are explained below, in rank order.`,
                fixNotes: "Follow the target patchit worked out, then rescan to check.",
                confidence: "medium",
                findings: unit.fingerprints.map((fingerprint) => ({
                  fingerprint,
                  risk: "An attacker who can reach this code path could use it as the advisory describes.",
                  exploitability: "possible",
                  likelyFalsePositive: false,
                  reason: "Nothing in the payload suggests the code is unused.",
                })),
              },
          };
      store.explanations.set(unitId, explanation);
      rerank(store, repoId);
      return ctx.reply({ explanation });
    },

    async getExplanation(repoId, unitId) {
      const explanation = store.explanations.get(unitId);
      const sentPayload = payloadOf(repoId, unitId);
      if (!explanation || !sentPayload) {
        return ctx.fail(404, "not_found", "This unit hasn't been explained.");
      }
      return ctx.reply({
        explanation,
        sentPayload,
        sentSystemPromptVersion: SYSTEM_PROMPT_VERSION,
      });
    },
  };
}
