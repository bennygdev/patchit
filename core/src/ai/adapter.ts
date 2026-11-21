import { AI_TIMEOUT_MS, LOCAL_AI_TIMEOUT_MS } from "../net/purposes.ts";
import { anthropicAdapter } from "./anthropic.ts";
import type { Adapter } from "./call.ts";
import type { ResolvedEndpoint } from "./config.ts";
import { compatibleAdapter, type JsonModeMemory } from "./openai-compatible.ts";

// DESIGN.md §12.3: 32 hex characters from crypto.randomBytes(16), nothing about the user
const INSTALL_ID = /^[0-9a-f]{32}$/;

export type AdapterDeps = {
  readonly fetch: typeof fetch;
  readonly installId: string;
  readonly jsonMode: JsonModeMemory;
  readonly now: () => Date;
};

// The net client's own timeout fires first, so its error (purpose and host only) is the one seen
const SDK_TIMEOUT_MARGIN_MS = 5000;

export function createAdapter(
  resolved: ResolvedEndpoint,
  key: string | null,
  deps: AdapterDeps,
): Adapter {
  if (!INSTALL_ID.test(deps.installId)) {
    throw new TypeError("The install ID must be 32 lowercase hex characters.");
  }
  const local = resolved.provider === "ollama" || resolved.provider === "openai-compatible";
  const timeoutMs = (local ? LOCAL_AI_TIMEOUT_MS : AI_TIMEOUT_MS) + SDK_TIMEOUT_MARGIN_MS;
  if (resolved.spec.adapter === "anthropic") {
    if (key === null) throw new TypeError("The Anthropic adapter needs a key.");
    return anthropicAdapter({
      fetch: deps.fetch,
      apiKey: key,
      baseUrl: resolved.baseUrl,
      timeoutMs,
      now: deps.now,
    });
  }
  return compatibleAdapter({
    provider: resolved.provider,
    fetch: deps.fetch,
    apiKey: key,
    baseUrl: resolved.baseUrl,
    timeoutMs,
    now: deps.now,
    safetyIdentifier: resolved.provider === "openai" ? deps.installId : null,
    jsonMode: deps.jsonMode,
  });
}
