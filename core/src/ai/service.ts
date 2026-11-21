import type { ConsentRequest, ModelsResponse, PreviewResponse, ProviderInfo } from "../api/ai.ts";
import type { RunMode } from "../api/common.ts";
import type { Consent } from "../api/settings.ts";
import type { NetPurpose } from "../net/purposes.ts";
import { createAdapter } from "./adapter.ts";
import type { Adapter } from "./call.ts";
import {
  type AiResult,
  aiFailure,
  type KeySource,
  loadKey,
  providerList,
  type ResolvedAi,
  type ResolvedEndpoint,
  resolveAi,
  resolveEndpoint,
} from "./config.ts";
import { type ConsentKey, consentKeyOf, grantConsent, hasConsent } from "./consent.ts";
import { explainPrepared, failureMessage, recordOf, type UnitOutcome } from "./explain.ts";
import { isUnchanged, type StoredExplanation } from "./explanations.ts";
import { noticeFor } from "./notices.ts";
import type { JsonModeMemory } from "./openai-compatible.ts";
import type { PayloadInput } from "./payload.ts";
import { inputHashOf, type Prepared, prepareUnit } from "./prepare.ts";
import type { AiSettings } from "./providers.ts";
import type { Redactor } from "./redact-pass.ts";

// What the server hands over; each call reads settings afresh, so a change applies at once
export type AiDeps = {
  readonly mode: RunMode;
  readonly settings: () => Promise<AiSettings>;
  readonly keys: KeySource;
  // net.forPurpose: the allowlisted client for each provider's purpose (DESIGN.md §17.1)
  readonly fetchFor: (purpose: NetPurpose) => typeof fetch;
  readonly redact: Redactor;
  readonly installId: string;
  readonly now: () => Date;
};

export type Ready = {
  readonly resolved: ResolvedAi;
  readonly consentKey: ConsentKey;
  readonly consented: boolean;
  readonly adapter: Adapter;
};

export type ExplainResult = {
  readonly record: StoredExplanation;
  readonly called: boolean;
};

export type AiService = {
  providers(): Promise<ProviderInfo[]>;
  models(signal?: AbortSignal): Promise<AiResult<ModelsResponse>>;
  ready(): Promise<AiResult<Ready>>;
  // Settings resolved without the key: enough for inputHash and the preview
  resolved(): Promise<AiResult<ResolvedAi>>;
  inputHash(input: PayloadInput): Promise<AiResult<string>>;
  preview(input: PayloadInput): Promise<AiResult<PreviewResponse>>;
  grant(request: ConsentRequest): Promise<AiResult<Consent[]>>;
  explain(
    input: PayloadInput,
    previous: StoredExplanation | null,
    options: { regenerate: boolean; signal?: AbortSignal },
  ): Promise<AiResult<ExplainResult>>;
  send(prepared: Prepared, ready: Ready, signal?: AbortSignal): Promise<UnitOutcome>;
  prepare(input: PayloadInput, ready: Ready): Promise<AiResult<Prepared>>;
};

const CONSENT_REQUIRED =
  "patchit needs your OK before it sends anything to this provider. Look at the preview first.";

export function createAiService(deps: AiDeps): AiService {
  const jsonMode: JsonModeMemory = new Set();

  const resolve = async (): Promise<AiResult<{ ai: AiSettings; resolved: ResolvedAi }>> => {
    const ai = await deps.settings();
    const resolved = resolveAi(ai, deps.mode, deps.keys);
    return resolved.ok ? { ok: true, value: { ai, resolved: resolved.value } } : resolved;
  };

  const adapterFor = async (endpoint: ResolvedEndpoint): Promise<AiResult<Adapter>> => {
    const key = await loadKey(endpoint, deps.keys);
    if (!key.ok) return key;
    const adapter = createAdapter(endpoint, key.value, {
      fetch: deps.fetchFor(endpoint.spec.purpose),
      installId: deps.installId,
      jsonMode,
      now: deps.now,
    });
    return { ok: true, value: adapter };
  };

  const readyFrom = async (ai: AiSettings, resolved: ResolvedAi): Promise<AiResult<Ready>> => {
    const built = await adapterFor(resolved);
    if (!built.ok) return built;
    const adapter = built.value;
    const consentKey = consentKeyOf(resolved);
    return {
      ok: true,
      value: { resolved, consentKey, consented: hasConsent(ai.consents, consentKey), adapter },
    };
  };

  const ready = async (): Promise<AiResult<Ready>> => {
    const settled = await resolve();
    return settled.ok ? readyFrom(settled.value.ai, settled.value.resolved) : settled;
  };

  const prepare = (input: PayloadInput, r: Ready) => prepareUnit(input, r.resolved, deps.redact);

  // DESIGN.md §10.6: every send, manual or automatic, passes here, and none goes out without the OK
  const send = async (prepared: Prepared, r: Ready, signal?: AbortSignal): Promise<UnitOutcome> => {
    if (!r.consented) {
      const failure = { kind: "not_allowed", message: CONSENT_REQUIRED } as const;
      return { kind: "failed", model: r.resolved.model, failure };
    }
    return explainPrepared(prepared, r.adapter, r.resolved, signal);
  };

  return {
    providers: async () => providerList(await deps.settings(), deps.mode),

    async models(signal) {
      const endpoint = resolveEndpoint(await deps.settings(), deps.mode, deps.keys);
      if (!endpoint.ok) return endpoint;
      const adapter = await adapterFor(endpoint.value);
      if (!adapter.ok) return adapter;
      const listed = await adapter.value.listModels(signal);
      if (!listed.ok) return aiFailure("upstream_error", failureMessage(listed.failure, "manual"));
      return { ok: true, value: { models: listed.models } };
    },

    ready,

    async resolved() {
      const settled = await resolve();
      return settled.ok ? { ok: true, value: settled.value.resolved } : settled;
    },

    async inputHash(input) {
      const settled = await resolve();
      return settled.ok ? { ok: true, value: inputHashOf(input, settled.value.resolved) } : settled;
    },

    // DESIGN.md §10.6: the exact system prompt and payload a send would use, and the terms
    async preview(input) {
      const settled = await resolve();
      if (!settled.ok) return settled;
      const { ai, resolved } = settled.value;
      const prepared = await prepareUnit(input, resolved, deps.redact);
      if (!prepared.ok) return prepared;
      return {
        ok: true,
        value: {
          provider: resolved.provider,
          model: resolved.model,
          baseUrl: resolved.baseUrl,
          trainsOnInput: resolved.trainsOnInput,
          consentNeeded: !hasConsent(ai.consents, consentKeyOf(resolved)),
          notice: noticeFor(resolved.provider, ai),
          system: prepared.value.system,
          payload: prepared.value.payload,
          chars: prepared.value.payload.length,
        },
      };
    },

    async grant(request) {
      const settled = await resolve();
      if (!settled.ok) return settled;
      const { ai, resolved } = settled.value;
      return grantConsent(ai.consents, request, consentKeyOf(resolved), deps.now());
    },

    // DESIGN.md §16.13: unchanged inputs need no call; a failed call is an error, never stored
    async explain(input, previous, options) {
      const settled = await resolve();
      if (!settled.ok) return settled;
      const { ai, resolved } = settled.value;
      const hash = inputHashOf(input, resolved);
      if (!options.regenerate && previous !== null && isUnchanged(previous, hash)) {
        return { ok: true, value: { record: previous, called: false } };
      }
      const r = await readyFrom(ai, resolved);
      if (!r.ok) return r;
      if (!r.value.consented) return aiFailure("consent_required", CONSENT_REQUIRED);
      const prepared = await prepare(input, r.value);
      if (!prepared.ok) return prepared;
      const outcome = await send(prepared.value, r.value, options.signal);
      if (outcome.kind === "failed") {
        return aiFailure("upstream_error", failureMessage(outcome.failure, "manual"));
      }
      const record = recordOf(outcome, prepared.value, resolved, deps.now());
      return { ok: true, value: { record, called: true } };
    },

    send,
    prepare,
  };
}
