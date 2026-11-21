import type { KeyName, ProviderId, RunMode } from "../api/common.ts";
import type { Settings } from "../api/settings.ts";
import type { NetPurpose } from "../net/purposes.ts";

export type AiSettings = Settings["ai"];
export type AdapterKind = "anthropic" | "openai-compatible";

export type ProviderSpec = {
  readonly id: ProviderId;
  readonly name: string;
  readonly adapter: AdapterKind;
  readonly purpose: NetPurpose;
  readonly keyName: Exclude<KeyName, "github"> | null;
  readonly needsKey: boolean;
  readonly termsUrl: string | null;
  readonly suggestedModel: string | null;
};

// DESIGN.md §10.1 and §10.11. Gemini's and the compatible endpoint's training depend on settings
export const PROVIDERS: Readonly<Record<ProviderId, ProviderSpec>> = Object.freeze({
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    adapter: "anthropic",
    purpose: "ai-anthropic",
    keyName: "anthropic",
    needsKey: true,
    termsUrl:
      "https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data",
    suggestedModel: "claude-haiku-5-5",
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    adapter: "openai-compatible",
    purpose: "ai-openai",
    keyName: "openai",
    needsKey: true,
    termsUrl: "https://developers.openai.com/api/docs/guides/your-data",
    suggestedModel: "gpt-6-luna",
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    adapter: "openai-compatible",
    purpose: "ai-gemini",
    keyName: "gemini",
    needsKey: true,
    termsUrl: "https://aistudio.google.com/docs/terms",
    suggestedModel: null,
  },
  ollama: {
    id: "ollama",
    name: "Ollama (on this computer)",
    adapter: "openai-compatible",
    purpose: "ai-ollama",
    keyName: null,
    needsKey: false,
    termsUrl: null,
    suggestedModel: "qwen3.5:9b",
  },
  "openai-compatible": {
    id: "openai-compatible",
    name: "OpenAI-compatible endpoint",
    adapter: "openai-compatible",
    purpose: "ai-compatible",
    keyName: "openai-compatible",
    needsKey: false,
    termsUrl: null,
    suggestedModel: null,
  },
});

export const PROVIDER_IDS: readonly ProviderId[] = Object.freeze(
  Object.keys(PROVIDERS).filter((id): id is ProviderId => Object.hasOwn(PROVIDERS, id)),
);

const FIXED_BASE_URLS: Readonly<Partial<Record<ProviderId, string>>> = Object.freeze({
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
});

export const OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1/";
export const OLLAMA_DOCKER_BASE_URL = "http://host.docker.internal:11434/v1/";

export function defaultBaseUrl(id: ProviderId, mode: RunMode): string | null {
  if (id === "ollama") return mode === "docker" ? OLLAMA_DOCKER_BASE_URL : OLLAMA_BASE_URL;
  return FIXED_BASE_URLS[id] ?? null;
}

export function fixedBaseUrl(id: ProviderId): string | null {
  return FIXED_BASE_URLS[id] ?? null;
}

type TrainingSettings = Pick<AiSettings, "geminiTier" | "customTrainsOnInput">;

// DESIGN.md §10.1, §10.5: Gemini's free tier, and a compatible endpoint unless the user says no
export function trainsOnInput(id: ProviderId, ai: TrainingSettings): boolean {
  if (id === "gemini") return ai.geminiTier === "free";
  if (id === "openai-compatible") return ai.customTrainsOnInput;
  return false;
}

// DESIGN.md §10.11: gated cyber programmes and premium tiers are never suggested
const NEVER_SUGGESTED = /mythos|daybreak|fable/i;

export function mayBeSuggested(model: string): boolean {
  return !NEVER_SUGGESTED.test(model);
}
