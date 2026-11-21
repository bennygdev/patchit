import { z } from "zod";
import { fingerprint, httpsUrl, isoTime, keyName, providerId, unitId, uuid } from "./common.ts";
import { apiErrorBody } from "./errors.ts";

// DESIGN.md §10.3 and §10.8 (defaults)
export const AI_PAYLOAD_MAX_CHARS = 32_000;
export const AI_SUMMARY_MAX = 600;
export const AI_RISK_MAX = 1200;
export const AI_REASON_MAX = 600;
export const AI_FIX_NOTES_MAX = 1200;

export const modelId = z.string().trim().min(1).max(200);

// http is allowed only for local models (DESIGN.md §10.1 has the per-provider rules); a URL
// never carries a user name or password
export const aiBaseUrl = z
  .url({ protocol: /^https?$/ })
  .max(2048)
  .refine((url) => {
    const parsed = new URL(url);
    return parsed.username === "" && parsed.password === "";
  }, "A base URL can't hold a user name or password");

export const explanationState = z.enum([
  "current",
  "stale",
  "declined",
  "failed",
  "invalid_output",
]);
export type ExplanationState = z.infer<typeof explanationState>;

export const exploitability = z.enum(["likely", "possible", "unlikely", "unknown"]);
export type Exploitability = z.infer<typeof exploitability>;

export const confidence = z.enum(["low", "medium", "high"]);
export type Confidence = z.infer<typeof confidence>;

export const explanationOutput = z.strictObject({
  summary: z.string().max(AI_SUMMARY_MAX),
  fixNotes: z.string().max(AI_FIX_NOTES_MAX),
  confidence,
  findings: z.array(
    z.strictObject({
      fingerprint,
      risk: z.string().max(AI_RISK_MAX),
      exploitability,
      likelyFalsePositive: z.boolean(),
      reason: z.string().max(AI_REASON_MAX),
    }),
  ),
});
export type ExplanationOutput = z.infer<typeof explanationOutput>;

export const explanation = z.strictObject({
  unitId,
  state: explanationState,
  provider: providerId,
  model: modelId,
  createdAt: isoTime,
  trainsOnInput: z.boolean(),
  output: explanationOutput.nullable(),
  declined: z
    .strictObject({
      category: z.string().min(1).max(100).nullable(),
      message: z.string().min(1).max(500),
    })
    .nullable(),
  error: apiErrorBody.nullable(),
});
export type Explanation = z.infer<typeof explanation>;

// GET /api/ai/providers
export const providerInfo = z.strictObject({
  id: providerId,
  name: z.string().min(1).max(100),
  baseUrl: aiBaseUrl.nullable(),
  keyName: keyName.exclude(["github"]).nullable(),
  needsKey: z.boolean(),
  trainsOnInput: z.union([z.boolean(), z.literal("user_choice")]),
  termsUrl: httpsUrl.nullable(),
  notice: z.string().min(1).max(2000),
  suggestedModel: modelId.nullable(),
});
export type ProviderInfo = z.infer<typeof providerInfo>;

export const providersResponse = z.strictObject({ providers: z.array(providerInfo) });
export type ProvidersResponse = z.infer<typeof providersResponse>;

// GET /api/ai/models
export const modelsResponse = z.strictObject({
  models: z.array(z.strictObject({ id: modelId, name: z.string().min(1).max(200) })),
});
export type ModelsResponse = z.infer<typeof modelsResponse>;

// POST /api/ai/preview: payload is the exact string that would be sent (DESIGN.md §10.6)
export const previewRequest = z.strictObject({ repoId: uuid, unitId });
export type PreviewRequest = z.infer<typeof previewRequest>;

export const previewResponse = z.strictObject({
  provider: providerId,
  model: modelId,
  baseUrl: aiBaseUrl,
  trainsOnInput: z.boolean(),
  consentNeeded: z.boolean(),
  notice: z.string().min(1).max(2000),
  system: z.string().min(1).max(20_000),
  payload: z.string().min(1).max(AI_PAYLOAD_MAX_CHARS),
  chars: z.int().min(0),
});
export type PreviewResponse = z.infer<typeof previewResponse>;

// POST /api/ai/consent: the consent key (DESIGN.md §10.6)
export const consentRequest = z.strictObject({
  provider: providerId,
  baseUrl: aiBaseUrl,
  trainsOnInput: z.boolean(),
});
export type ConsentRequest = z.infer<typeof consentRequest>;

// POST /api/ai/explain
export const explainRequest = z.strictObject({
  repoId: uuid,
  unitId,
  regenerate: z.boolean(),
});
export type ExplainRequest = z.infer<typeof explainRequest>;

export const explainResponse = z.strictObject({ explanation });
export type ExplainResponse = z.infer<typeof explainResponse>;

// GET /api/repos/:repoId/explanations/:unitId
export const explanationResponse = z.strictObject({
  explanation,
  sentPayload: z.string().min(1).max(AI_PAYLOAD_MAX_CHARS),
  sentSystemPromptVersion: z.int().positive(),
});
export type ExplanationResponse = z.infer<typeof explanationResponse>;
