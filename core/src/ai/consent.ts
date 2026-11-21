import type { ConsentRequest } from "../api/ai.ts";
import type { ProviderId } from "../api/common.ts";
import type { Consent } from "../api/settings.ts";
import { type AiResult, aiFailure, type ResolvedAi } from "./config.ts";

// DESIGN.md §10.6: one OK per provider, base URL and trains-on-input
export type ConsentKey = {
  readonly provider: ProviderId;
  readonly baseUrl: string;
  readonly trainsOnInput: boolean;
};

export function consentKeyOf(resolved: ResolvedAi): ConsentKey {
  return {
    provider: resolved.provider,
    baseUrl: resolved.baseUrl,
    trainsOnInput: resolved.trainsOnInput,
  };
}

export function sameConsentKey(a: ConsentKey, b: ConsentKey): boolean {
  return (
    a.provider === b.provider && a.baseUrl === b.baseUrl && a.trainsOnInput === b.trainsOnInput
  );
}

export function hasConsent(consents: readonly Consent[], key: ConsentKey): boolean {
  return consents.some((c) => sameConsentKey(c, key));
}

const MISMATCH =
  "Settings changed since this preview was shown. Look at the new preview, then agree to that one.";

// POST /api/ai/consent: only for the key the current settings would send to (DESIGN.md §16.13)
export function grantConsent(
  consents: readonly Consent[],
  request: ConsentRequest,
  current: ConsentKey,
  now: Date,
): AiResult<Consent[]> {
  if (!sameConsentKey(request, current)) return aiFailure("consent_mismatch", MISMATCH);
  const others = consents.filter((c) => !sameConsentKey(c, current));
  const granted: Consent = { ...current, grantedAt: now.toISOString() };
  return { ok: true, value: [...others, granted] };
}

export function withdrawConsents(): Consent[] {
  return [];
}
