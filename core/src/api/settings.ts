import { z } from "zod";
import { aiBaseUrl, modelId } from "./ai.ts";
import { isoTime, providerId } from "./common.ts";
import { githubLogin } from "./github.ts";

export const MAX_UNITS_PER_SCAN = 1000;

// A GitHub App's public client ID and its URL slug (DESIGN.md §11.4)
export const githubClientId = z.string().regex(/^[A-Za-z0-9.]{1,100}$/);
export const githubAppSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,99})$/);

export const consent = z.strictObject({
  provider: providerId,
  baseUrl: aiBaseUrl,
  trainsOnInput: z.boolean(),
  grantedAt: isoTime,
});
export type Consent = z.infer<typeof consent>;

const osvSettings = z.strictObject({ mode: z.enum(["online", "offline"]) });

const aiSettings = z.strictObject({
  provider: providerId.nullable(),
  model: modelId.nullable(),
  fallbackModel: modelId.nullable(),
  baseUrl: aiBaseUrl.nullable(),
  geminiTier: z.enum(["free", "paid"]),
  customTrainsOnInput: z.boolean(),
  autoExplain: z.boolean(),
  maxUnitsPerScan: z.int().min(0).max(MAX_UNITS_PER_SCAN),
  consents: z.array(consent),
});

const githubSettings = z.strictObject({
  clientId: githubClientId.nullable(),
  appSlug: githubAppSlug.nullable(),
  usingOwnApp: z.boolean(),
  login: githubLogin.nullable(),
});

const dailySettings = z.strictObject({ enabled: z.boolean() });

// GET /api/settings (DESIGN.md §16.14)
export const settings = z.strictObject({
  osv: osvSettings,
  ai: aiSettings,
  github: githubSettings,
  daily: dailySettings,
});
export type Settings = z.infer<typeof settings>;

// PATCH /api/settings: no consents, and no read-only fields (DESIGN.md §16.14)
export const settingsPatch = z.strictObject({
  osv: osvSettings.partial().optional(),
  ai: aiSettings.omit({ consents: true }).partial().optional(),
  github: githubSettings.pick({ clientId: true, appSlug: true }).partial().optional(),
  daily: dailySettings.partial().optional(),
});
export type SettingsPatch = z.infer<typeof settingsPatch>;
