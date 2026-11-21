import type { AsyncEntry, EntryOptions } from "@napi-rs/keyring";
import type { KeyName } from "../api/common.ts";
import type { BackendDone, BackendRead, KeyBackend } from "./backend.ts";

// wincred.h: a blob holds at most 5 * 512 bytes, and the Windows store writes UTF-16LE
export const CRED_MAX_CREDENTIAL_BLOB_SIZE = 2560;

export function keychainLimit(platform: NodeJS.Platform): number | null {
  return platform === "win32" ? CRED_MAX_CREDENTIAL_BLOB_SIZE / 2 : null;
}

// DESIGN.md §11.2 names Secret Service; without this, Linux falls back to the session keyring
function entryOptions(platform: NodeJS.Platform): EntryOptions | undefined {
  return platform === "linux" ? { linux: { store: "secret-service" } } : undefined;
}

export type OsKeychainOptions = { readonly service: string; readonly platform: NodeJS.Platform };

// Null when the native module can't load; keychain errors are dropped, never passed on
export async function openOsKeychain(options: OsKeychainOptions): Promise<KeyBackend | null> {
  let keyring: typeof import("@napi-rs/keyring");
  try {
    keyring = await import("@napi-rs/keyring");
  } catch {
    return null;
  }
  const entry = (name: KeyName): AsyncEntry =>
    new keyring.AsyncEntry(options.service, name, entryOptions(options.platform));

  const read = async (name: KeyName): Promise<BackendRead> => {
    try {
      return { ok: true, value: await entry(name).getPassword() };
    } catch {
      return { ok: false };
    }
  };
  const write = async (name: KeyName, value: string): Promise<BackendDone> => {
    try {
      await entry(name).setPassword(value);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  };
  const remove = async (name: KeyName): Promise<BackendDone> => {
    try {
      await entry(name).deletePassword();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  };
  return {
    source: "keychain",
    maxValueUnits: keychainLimit(options.platform),
    read,
    write,
    remove,
  };
}
