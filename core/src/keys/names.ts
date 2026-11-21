import type { KeyName } from "../api/common.ts";

export const KEYCHAIN_SERVICE = "patchit";

export const COMPATIBLE_BASE_URL_VAR = "PATCHIT_OPENAI_COMPATIBLE_BASE_URL";

export const SECRET_FILE_MAX_BYTES = 16 * 1024;

export type ExternalNames = { readonly envVar: string; readonly secretFile: string };

// DESIGN.md §11.1: only PATCHIT_* names, so a key exported for another tool is never used
export const EXTERNAL_NAMES: Readonly<Record<KeyName, ExternalNames>> = Object.freeze({
  anthropic: { envVar: "PATCHIT_ANTHROPIC_API_KEY", secretFile: "patchit_anthropic_api_key" },
  openai: { envVar: "PATCHIT_OPENAI_API_KEY", secretFile: "patchit_openai_api_key" },
  gemini: { envVar: "PATCHIT_GEMINI_API_KEY", secretFile: "patchit_gemini_api_key" },
  "openai-compatible": {
    envVar: "PATCHIT_OPENAI_COMPATIBLE_API_KEY",
    secretFile: "patchit_openai_compatible_api_key",
  },
  github: { envVar: "PATCHIT_GITHUB_TOKEN", secretFile: "patchit_github_token" },
});
