import type { ProviderInfo } from "../api/ai.ts";
import type { ProviderId, RunMode } from "../api/common.ts";
import type { KeyStore } from "../keys/store.ts";
import { checkCompatibleBaseUrl, checkOllamaBaseUrl } from "../net/urls.ts";
import { noticeFor } from "./notices.ts";
import {
  type AiSettings,
  defaultBaseUrl,
  fixedBaseUrl,
  PROVIDER_IDS,
  PROVIDERS,
  type ProviderSpec,
  trainsOnInput,
} from "./providers.ts";

export type AiFailureCode =
  | "provider_not_configured"
  | "key_missing"
  | "key_store_unavailable"
  | "consent_required"
  | "consent_mismatch"
  | "scanner_unavailable"
  | "invalid_state"
  | "upstream_error";

export type AiFailure = {
  readonly ok: false;
  readonly code: AiFailureCode;
  readonly message: string;
};
export type AiResult<T> = { readonly ok: true; readonly value: T } | AiFailure;

export const aiFailure = (code: AiFailureCode, message: string): AiFailure => ({
  ok: false,
  code,
  message,
});

export type ResolvedAi = {
  readonly provider: ProviderId;
  readonly spec: ProviderSpec;
  readonly model: string;
  readonly fallbackModel: string | null;
  readonly baseUrl: string;
  readonly trainsOnInput: boolean;
};

// The provider and its address, without a model: enough to list the provider's models
export type ResolvedEndpoint = Pick<ResolvedAi, "provider" | "spec" | "baseUrl">;

export type KeySource = Pick<KeyStore, "use" | "compatibleBaseUrl">;

function configuredBaseUrl(
  id: ProviderId,
  ai: AiSettings,
  mode: RunMode,
  keys: Pick<KeySource, "compatibleBaseUrl">,
): AiResult<string> {
  const fixed = fixedBaseUrl(id);
  if (fixed !== null) return { ok: true, value: fixed };
  if (id === "ollama") {
    const raw = ai.baseUrl ?? defaultBaseUrl(id, mode) ?? "";
    const checked = checkOllamaBaseUrl(raw, { mode });
    return checked.ok
      ? { ok: true, value: raw }
      : aiFailure("provider_not_configured", checked.reason);
  }
  // DESIGN.md §11.1: while PATCHIT_OPENAI_COMPATIBLE_BASE_URL is set, it is the address
  const raw = keys.compatibleBaseUrl ?? ai.baseUrl;
  if (raw === null) {
    return aiFailure("provider_not_configured", "Set the endpoint's address in Settings first.");
  }
  const checked = checkCompatibleBaseUrl(raw, { mode });
  return checked.ok
    ? { ok: true, value: raw }
    : aiFailure("provider_not_configured", checked.reason);
}

const NO_PROVIDER = "Pick an AI provider in Settings first.";

// DESIGN.md §10.11: the models list needs the provider and its address, not a model
export function resolveEndpoint(
  ai: AiSettings,
  mode: RunMode,
  keys: Pick<KeySource, "compatibleBaseUrl">,
): AiResult<ResolvedEndpoint> {
  if (ai.provider === null) return aiFailure("provider_not_configured", NO_PROVIDER);
  const baseUrl = configuredBaseUrl(ai.provider, ai, mode, keys);
  if (!baseUrl.ok) return baseUrl;
  return {
    ok: true,
    value: { provider: ai.provider, spec: PROVIDERS[ai.provider], baseUrl: baseUrl.value },
  };
}

// DESIGN.md §10.6: nothing is preselected, so no provider means nothing can be sent
export function resolveAi(
  ai: AiSettings,
  mode: RunMode,
  keys: Pick<KeySource, "compatibleBaseUrl">,
): AiResult<ResolvedAi> {
  if (ai.provider === null) return aiFailure("provider_not_configured", NO_PROVIDER);
  if (ai.model === null)
    return aiFailure("provider_not_configured", "Pick a model in Settings first.");
  const endpoint = resolveEndpoint(ai, mode, keys);
  if (!endpoint.ok) return endpoint;
  return {
    ok: true,
    value: {
      ...endpoint.value,
      model: ai.model,
      fallbackModel: ai.fallbackModel,
      trainsOnInput: trainsOnInput(endpoint.value.provider, ai),
    },
  };
}

// DESIGN.md §11.3: use() only here, for the adapter. The compatible key is optional, but a key set
// for another address is unusable, never sent to this one (§10.1)
export async function loadKey(
  resolved: ResolvedEndpoint,
  keys: KeySource,
): Promise<AiResult<string | null>> {
  const name = resolved.spec.keyName;
  if (name === null) return { ok: true, value: null };
  const binding = name === "openai-compatible" ? { baseUrl: resolved.baseUrl } : undefined;
  const used = await keys.use(name, binding);
  if (used.ok) return { ok: true, value: used.value };
  if (name === "openai-compatible" && used.reason === "not_set") return { ok: true, value: null };
  const code: AiFailureCode =
    used.code === "provider_not_configured" || used.code === "key_store_unavailable"
      ? used.code
      : "key_missing";
  return aiFailure(code, used.message);
}

export function providerList(ai: AiSettings, mode: RunMode): ProviderInfo[] {
  return PROVIDER_IDS.map((id) => {
    const spec = PROVIDERS[id];
    const userChoice = id === "gemini" || id === "openai-compatible";
    return {
      id,
      name: spec.name,
      baseUrl: defaultBaseUrl(id, mode),
      keyName: spec.keyName,
      needsKey: spec.needsKey,
      trainsOnInput: userChoice ? "user_choice" : trainsOnInput(id, ai),
      termsUrl: spec.termsUrl,
      notice: noticeFor(id, ai),
      suggestedModel: spec.suggestedModel,
    };
  });
}
