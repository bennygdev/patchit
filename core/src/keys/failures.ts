import type { KeyName } from "../api/common.ts";
import { COMPATIBLE_BASE_URL_VAR, EXTERNAL_NAMES } from "./names.ts";
import { VALUE_PROBLEM_TEXT, type ValueProblem } from "./value.ts";

export type KeyErrorCode =
  | "invalid_request"
  | "key_missing"
  | "key_managed_externally"
  | "key_store_unavailable"
  | "provider_not_configured";

export type KeyErrorReason =
  | ValueProblem
  | "too_large_for_keychain"
  | "not_set"
  | "corrupt"
  | "other_url"
  | "no_base_url"
  | "base_url_fixed"
  | "managed"
  | "no_keychain"
  | "keychain_failed";

// Messages are built only from names and limits, never from a value (DESIGN.md §13.8)
export type KeyFailure = {
  readonly ok: false;
  readonly code: KeyErrorCode;
  readonly reason: KeyErrorReason;
  readonly message: string;
};

function failure(code: KeyErrorCode, reason: KeyErrorReason, message: string): KeyFailure {
  return { ok: false, code, reason, message };
}

const LABELS: Readonly<Record<KeyName, string>> = Object.freeze({
  anthropic: "Anthropic API key",
  openai: "OpenAI API key",
  gemini: "Gemini API key",
  "openai-compatible": "OpenAI-compatible API key",
  github: "GitHub token",
});

export function managedFailure(name: KeyName, source: "env" | "secret_file"): KeyFailure {
  const { envVar, secretFile } = EXTERNAL_NAMES[name];
  const where = source === "env" ? envVar : `the secret file ${secretFile}`;
  return failure(
    "key_managed_externally",
    "managed",
    `The ${LABELS[name]} is set by ${where}, outside patchit. Change or remove it there.`,
  );
}

export function noKeychainFailure(name: KeyName): KeyFailure {
  const { envVar } = EXTERNAL_NAMES[name];
  return failure(
    "key_store_unavailable",
    "no_keychain",
    `No keychain found. Set ${envVar} instead.`,
  );
}

export function keychainFailedFailure(name: KeyName): KeyFailure {
  const { envVar } = EXTERNAL_NAMES[name];
  return failure(
    "key_store_unavailable",
    "keychain_failed",
    `The keychain didn't answer. Unlock it and try again, or set ${envVar} instead.`,
  );
}

export function valueFailure(name: KeyName, problem: ValueProblem): KeyFailure {
  return failure(
    "invalid_request",
    problem,
    `The ${LABELS[name]} wasn't saved: ${VALUE_PROBLEM_TEXT[problem]}.`,
  );
}

export function tooLargeFailure(name: KeyName, maxUnits: number): KeyFailure {
  const { envVar } = EXTERNAL_NAMES[name];
  const room = `${maxUnits.toLocaleString("en-GB")} characters per entry`;
  return failure(
    "invalid_request",
    "too_large_for_keychain",
    `The ${LABELS[name]} is too long for Windows Credential Manager, which holds ${room}. Set ${envVar} instead.`,
  );
}

export function notSetFailure(name: KeyName): KeyFailure {
  return failure("key_missing", "not_set", `No ${LABELS[name]} is set.`);
}

export function corruptFailure(name: KeyName): KeyFailure {
  const again = name === "github" ? "Connect GitHub again." : "Set it again.";
  return failure("key_missing", "corrupt", `The saved ${LABELS[name]} can't be read. ${again}`);
}

export function otherUrlFailure(): KeyFailure {
  return failure(
    "key_missing",
    "other_url",
    "The OpenAI-compatible API key was set for another address. Set it again for this one.",
  );
}

export function noBaseUrlFailure(managed: boolean): KeyFailure {
  const what = managed
    ? `Set ${COMPATIBLE_BASE_URL_VAR} too.`
    : "Set its address in Settings first.";
  return failure(
    "provider_not_configured",
    "no_base_url",
    `The OpenAI-compatible API key needs its address. ${what}`,
  );
}

export function baseUrlFixedFailure(): KeyFailure {
  return failure(
    "provider_not_configured",
    "base_url_fixed",
    `The OpenAI-compatible address is set by ${COMPATIBLE_BASE_URL_VAR}. Use that address.`,
  );
}

export function badBaseUrlFailure(reason: string): KeyFailure {
  return failure("provider_not_configured", "no_base_url", reason);
}
