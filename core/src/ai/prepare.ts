import type { ProviderId } from "../api/common.ts";
import { sha256Hex } from "../findings/fingerprint.ts";
import { fitPayload, payloadText } from "./caps.ts";
import { type AiResult, aiFailure } from "./config.ts";
import { type AiPayload, buildPayload, type PayloadInput } from "./payload.ts";
import { type Redactor, redactPayload } from "./redact-pass.ts";
import { SYSTEM_PROMPT, SYSTEM_PROMPT_VERSION } from "./system-prompt.ts";

export type SendTarget = {
  readonly provider: ProviderId;
  readonly model: string;
  readonly trainsOnInput: boolean;
};

// Exactly what one explanation sends; the preview shows these same strings (DESIGN.md §10.6)
export type Prepared = {
  readonly system: string;
  readonly systemVersion: number;
  readonly payload: string;
  readonly inputHash: string;
  readonly refs: ReadonlyMap<string, string>;
  readonly trainsOnInput: boolean;
};

function hashOf(payload: AiPayload, target: SendTarget): string {
  const parts = [SYSTEM_PROMPT_VERSION, target.provider, target.model, payloadText(payload)];
  return sha256Hex(JSON.stringify(parts));
}

// DESIGN.md §10.7: version, provider, model and payload, taken before the last redaction pass,
// so the hash needs no Betterleaks run and is the same for the same inputs
export function inputHashOf(input: PayloadInput, target: SendTarget): string {
  return hashOf(buildPayload(input, target.trainsOnInput).payload, target);
}

export async function prepareUnit(
  input: PayloadInput,
  target: SendTarget,
  redact: Redactor,
): Promise<AiResult<Prepared>> {
  const built = buildPayload(input, target.trainsOnInput);
  const redacted = await redactPayload(built.payload, redact);
  // Betterleaks missing stops every send; a failed check or an oversized unit stops this one
  if (!redacted.ok && redacted.reason === "not_available") {
    return aiFailure(
      "scanner_unavailable",
      `patchit's last secret check isn't available, so nothing was sent (${redacted.message}).`,
    );
  }
  if (!redacted.ok) {
    return aiFailure("invalid_state", "patchit's last secret check failed, so nothing was sent.");
  }
  const fitted = fitPayload(redacted.payload);
  if (fitted === null) {
    return aiFailure("invalid_state", "This unit is too large to send, even cut down.");
  }
  const sent = new Set(fitted.findings.map((f) => f.ref));
  const refs = new Map([...built.refs].filter(([ref]) => sent.has(ref)));
  return {
    ok: true,
    value: {
      system: SYSTEM_PROMPT,
      systemVersion: SYSTEM_PROMPT_VERSION,
      payload: payloadText(fitted),
      inputHash: hashOf(built.payload, target),
      refs,
      trainsOnInput: target.trainsOnInput,
    },
  };
}
