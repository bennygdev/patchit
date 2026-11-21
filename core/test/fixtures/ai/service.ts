import type { AiSettings } from "../../../src/ai/providers.ts";
import type { Redactor } from "../../../src/ai/redact-pass.ts";
import { type AiService, createAiService } from "../../../src/ai/service.ts";
import type { RunMode } from "../../../src/api/common.ts";
import { type KeyStore, openKeyStore } from "../../../src/keys/store.ts";
import { fakeKeychain } from "../keys/fake-keychain.ts";
import type { FakeProvider } from "./providers.ts";
import { ANTHROPIC_KEY, GEMINI_KEY, INSTALL_ID, OPENAI_KEY } from "./units.ts";

export type Harness = {
  readonly service: AiService;
  readonly keys: KeyStore;
  settings: AiSettings;
};

export type HarnessOptions = {
  readonly fake: FakeProvider;
  readonly redact: Redactor;
  readonly settings: AiSettings;
  readonly mode?: RunMode;
  readonly env?: Record<string, string>;
  readonly now?: () => Date;
};

export const KEY_ENV = {
  PATCHIT_ANTHROPIC_API_KEY: ANTHROPIC_KEY,
  PATCHIT_OPENAI_API_KEY: OPENAI_KEY,
  PATCHIT_GEMINI_API_KEY: GEMINI_KEY,
};

// The service wired as the server will wire it, with a real key store and the real net client
export async function harness(o: HarnessOptions): Promise<Harness> {
  const keys = await openKeyStore({
    mode: o.mode ?? "npx",
    env: o.env ?? KEY_ENV,
    secretsDir: null,
    keychain: fakeKeychain(),
  });
  const h: Harness = {
    keys,
    settings: o.settings,
    service: createAiService({
      mode: o.mode ?? "npx",
      settings: async () => h.settings,
      keys,
      fetchFor: o.fake.fetchFor,
      redact: o.redact,
      installId: INSTALL_ID,
      now: o.now ?? (() => new Date("2026-11-21T05:00:00Z")),
    }),
  };
  return h;
}
