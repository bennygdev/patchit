import { defaultBaseUrl, PROVIDERS } from "@patchit/core/ai/providers";
import type { ErrorDetail } from "@patchit/core/api/errors";
import { type Settings, type SettingsPatch, settingsPatch } from "@patchit/core/api/settings";
import { resolveApp } from "@patchit/core/github/app";
import { checkCompatibleBaseUrl, checkOllamaBaseUrl } from "@patchit/core/net/urls";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { type SettingsFile, toSettings } from "../store/settings.ts";
import { invalid } from "./fail.ts";

type Ai = SettingsFile["ai"];

// DESIGN.md §11.1: while the address variable is set, it is that provider's address
export function settingsView(s: Services, file: SettingsFile): Settings {
  const view = toSettings(file);
  const fixed = s.keys.compatibleBaseUrl;
  if (view.ai.provider !== "openai-compatible" || fixed === null) return view;
  return { ...view, ai: { ...view.ai, baseUrl: fixed } };
}

// DESIGN.md §16.14: a new provider brings its suggested model and its default address
function withProvider(s: Services, ai: Ai, patch: NonNullable<SettingsPatch["ai"]>): Ai {
  if (patch.provider === undefined || patch.provider === ai.provider) return ai;
  const provider = patch.provider;
  if (provider === null) return { ...ai, provider, model: null, baseUrl: null };
  const baseUrl =
    provider === "ollama"
      ? defaultBaseUrl("ollama", s.mode)
      : provider === "openai-compatible"
        ? s.keys.compatibleBaseUrl
        : null;
  return { ...ai, provider, model: PROVIDERS[provider].suggestedModel, baseUrl };
}

type Checked = { ok: true } | { ok: false; response: Response };

// DESIGN.md §10.1: the address rules per provider; only Ollama and compatible ones take one
function checkBaseUrl(s: Services, ai: Ai, patch: NonNullable<SettingsPatch["ai"]>): Checked {
  if (patch.baseUrl === undefined) return { ok: true };
  const bad = (problem: string): Checked => {
    const detail: ErrorDetail = { path: "ai.baseUrl", problem };
    return { ok: false, response: invalid([detail], problem) };
  };
  const url = patch.baseUrl;
  if (ai.provider === "openai-compatible") {
    const fixed = s.keys.compatibleBaseUrl;
    if (fixed !== null && url !== fixed) {
      const message = "PATCHIT_OPENAI_COMPATIBLE_BASE_URL sets this address. Change it there.";
      return { ok: false, response: apiError("key_managed_externally", message) };
    }
    if (url === null) return { ok: true };
    const checked = checkCompatibleBaseUrl(url, { mode: s.mode });
    return checked.ok ? { ok: true } : bad(checked.reason);
  }
  if (ai.provider === "ollama") {
    if (url === null) return { ok: true };
    const checked = checkOllamaBaseUrl(url, { mode: s.mode });
    return checked.ok ? { ok: true } : bad(checked.reason);
  }
  return url === null ? { ok: true } : bad("Only Ollama and compatible endpoints take an address.");
}

function applyAi(s: Services, current: Ai, patch: SettingsPatch["ai"]): Ai | Response {
  if (patch === undefined) return current;
  const next = withProvider(s, current, patch);
  const { provider: _provider, ...rest } = patch;
  const checked = checkBaseUrl(s, next, patch);
  if (!checked.ok) return checked.response;
  const merged: Ai = { ...next };
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined) Object.assign(merged, { [key]: value });
  }
  return merged;
}

// DESIGN.md §16.14
export function settingsRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/settings",
      params: noParams,
      query: noQuery,
      handle: ({ c }) => c.json(settingsView(s, s.settings.current())),
    }),
    writeRoute({
      method: "PATCH",
      path: "/api/settings",
      params: noParams,
      query: noQuery,
      body: settingsPatch,
      handle: async ({ c, body }) => {
        const current = s.settings.current();
        const ai = applyAi(s, current.ai, body.ai);
        if (ai instanceof Response) return ai;
        const github = { ...current.github, ...body.github };
        const app = resolveApp(github);
        const clientChanged = github.clientId !== current.github.clientId;
        // Device-flow tokens belong to the app that issued them: a new app means signing in again
        if (clientChanged && (await s.github.auth.connection()).method === "app") {
          const out = await s.github.auth.disconnect();
          if (!out.ok) return apiError("key_store_unavailable", out.message);
          github.login = null;
        }
        const written = await s.settings.update((file) => ({
          ...file,
          osv: { ...file.osv, ...body.osv },
          ai,
          github: { ...github, usingOwnApp: app?.usingOwnApp ?? false },
          daily: { ...file.daily, ...body.daily },
        }));
        if (!written.ok) return apiError("invalid_state", written.message);
        return c.json(settingsView(s, written.value));
      },
    }),
  ];
}
