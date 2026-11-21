import type { KeyName, RunMode } from "../api/common.ts";
import type { KeySource, KeyStatus, SettableKeyName } from "../api/keys.ts";
import { checkCompatibleBaseUrl } from "../net/urls.ts";
import { createMemoryBackend, type KeyBackend } from "./backend.ts";
import {
  badBaseUrlFailure,
  baseUrlFixedFailure,
  corruptFailure,
  type KeyFailure,
  keychainFailedFailure,
  managedFailure,
  noBaseUrlFailure,
  noKeychainFailure,
  notSetFailure,
  otherUrlFailure,
  tooLargeFailure,
  valueFailure,
} from "./failures.ts";
import { type ManagedOptions, readManagedKeys } from "./managed.ts";
import { compatibleEntryFor, type GithubToken, githubToken, parseStored } from "./stored.ts";
import { checkKeyValue } from "./value.ts";

export type KeyState = Omit<KeyStatus, "name">;
export type KeyDone = { readonly ok: true } | KeyFailure;
export type KeyUse<T> =
  | { readonly ok: true; readonly value: T; readonly source: KeySource }
  | KeyFailure;

export type BaseUrlBinding = { readonly baseUrl: string | null };

export interface KeyStore {
  // From PATCHIT_OPENAI_COMPATIBLE_BASE_URL; while set, it is that provider's address
  readonly compatibleBaseUrl: string | null;
  // Start-up notes for the log; they name variables and files, never values
  readonly problems: readonly string[];
  has(name: KeyName, binding?: BaseUrlBinding): Promise<KeyState>;
  set(name: SettableKeyName, value: string, binding?: BaseUrlBinding): Promise<KeyDone>;
  delete(name: KeyName): Promise<KeyDone>;
  // Server-side callers only, which send the key to its own host (DESIGN.md §11.3)
  use(name: SettableKeyName, binding?: BaseUrlBinding): Promise<KeyUse<string>>;
  setGithubToken(token: GithubToken): Promise<KeyDone>;
  useGithubToken(): Promise<KeyUse<GithubToken>>;
}

export type KeyStoreOptions = ManagedOptions & {
  readonly mode: RunMode;
  readonly keychain: KeyBackend | null;
};

type Found =
  | { readonly kind: "none" }
  | { readonly kind: "failed" }
  | { readonly kind: "found"; readonly source: KeySource; readonly text: string };

const MANAGED_SOURCES: readonly KeySource[] = ["env", "secret_file"];

export async function openKeyStore(options: KeyStoreOptions): Promise<KeyStore> {
  const managed = await readManagedKeys(options);
  const urlMode = { mode: options.mode };
  const compatibleEntry = compatibleEntryFor(urlMode);
  // DESIGN.md §11.2: the keychain in npx mode, memory in Docker mode, never the other way round
  const backend = options.mode === "docker" ? createMemoryBackend() : options.keychain;

  const find = async (name: KeyName): Promise<Found> => {
    const outside = managed.keys.get(name);
    if (outside !== undefined) {
      return { kind: "found", source: outside.source, text: outside.value };
    }
    if (backend === null) return { kind: "none" };
    const read = await backend.read(name);
    if (!read.ok) return { kind: "failed" };
    if (read.value === null) return { kind: "none" };
    return { kind: "found", source: backend.source, text: read.value };
  };

  const compatibleKey = (found: Found, binding: BaseUrlBinding | undefined): KeyUse<string> => {
    if (found.kind === "none") return notSetFailure("openai-compatible");
    if (found.kind === "failed") return keychainFailedFailure("openai-compatible");
    const isManaged = MANAGED_SOURCES.includes(found.source);
    const entry = isManaged
      ? { baseUrl: managed.compatibleBaseUrl, apiKey: found.text }
      : parseStored(compatibleEntry, found.text);
    if (entry === null) return corruptFailure("openai-compatible");
    if (entry.baseUrl === null) return noBaseUrlFailure(true);
    const wanted = binding?.baseUrl ?? null;
    if (wanted === null) return noBaseUrlFailure(false);
    // Exact match only: a key set for one address is never sent to another (DESIGN.md §10.1)
    if (wanted !== entry.baseUrl) return otherUrlFailure();
    return { ok: true, value: entry.apiKey, source: found.source };
  };

  const plainKey = (name: KeyName, found: Found): KeyUse<string> => {
    if (found.kind === "none") return notSetFailure(name);
    if (found.kind === "failed") return keychainFailedFailure(name);
    return { ok: true, value: found.text, source: found.source };
  };

  const github = (found: Found): KeyUse<GithubToken> => {
    if (found.kind === "none") return notSetFailure("github");
    if (found.kind === "failed") return keychainFailedFailure("github");
    // DESIGN.md §11.1: PATCHIT_GITHUB_TOKEN is a plain token, not the JSON
    if (MANAGED_SOURCES.includes(found.source)) {
      return { ok: true, value: { kind: "pat", accessToken: found.text }, source: found.source };
    }
    const token = parseStored(githubToken, found.text);
    if (token === null) return corruptFailure("github");
    return { ok: true, value: token, source: found.source };
  };

  const use = async (name: SettableKeyName, binding?: BaseUrlBinding): Promise<KeyUse<string>> => {
    const found = await find(name);
    return name === "openai-compatible" ? compatibleKey(found, binding) : plainKey(name, found);
  };

  const has = async (name: KeyName, binding?: BaseUrlBinding): Promise<KeyState> => {
    const found = await find(name);
    if (found.kind === "failed") return { set: false, source: null, writable: false };
    if (found.kind === "none") return { set: false, source: null, writable: backend !== null };
    const usable =
      name === "github"
        ? github(found).ok
        : name === "openai-compatible"
          ? compatibleKey(found, binding).ok
          : true;
    return { set: usable, source: found.source, writable: !MANAGED_SOURCES.includes(found.source) };
  };

  const store = async (name: KeyName, text: string): Promise<KeyDone> => {
    const outside = managed.keys.get(name);
    if (outside !== undefined) return managedFailure(name, outside.source);
    if (backend === null) return noKeychainFailure(name);
    if (backend.maxValueUnits !== null && text.length > backend.maxValueUnits) {
      return tooLargeFailure(name, backend.maxValueUnits);
    }
    const written = await backend.write(name, text);
    return written.ok ? { ok: true } : keychainFailedFailure(name);
  };

  const set = async (
    name: SettableKeyName,
    value: string,
    binding?: BaseUrlBinding,
  ): Promise<KeyDone> => {
    const outside = managed.keys.get(name);
    if (outside !== undefined) return managedFailure(name, outside.source);
    if (backend === null) return noKeychainFailure(name);
    const checked = checkKeyValue(value);
    if (!checked.ok) return valueFailure(name, checked.problem);
    if (name !== "openai-compatible") return store(name, checked.value);

    const baseUrl = binding?.baseUrl ?? null;
    if (baseUrl === null) return noBaseUrlFailure(false);
    const url = checkCompatibleBaseUrl(baseUrl, urlMode);
    if (!url.ok) return badBaseUrlFailure(url.reason);
    if (managed.compatibleBaseUrl !== null && baseUrl !== managed.compatibleBaseUrl) {
      return baseUrlFixedFailure();
    }
    return store(name, JSON.stringify({ baseUrl, apiKey: checked.value }));
  };

  const setGithubToken = async (token: GithubToken): Promise<KeyDone> => {
    const parsed = githubToken.safeParse(token);
    if (!parsed.success) return valueFailure("github", "malformed");
    return store("github", JSON.stringify(parsed.data));
  };

  const remove = async (name: KeyName): Promise<KeyDone> => {
    const outside = managed.keys.get(name);
    if (outside !== undefined) return managedFailure(name, outside.source);
    if (backend === null) return { ok: true };
    const removed = await backend.remove(name);
    return removed.ok ? { ok: true } : keychainFailedFailure(name);
  };

  return {
    compatibleBaseUrl: managed.compatibleBaseUrl,
    problems: managed.problems,
    has,
    set,
    delete: remove,
    use,
    setGithubToken,
    useGithubToken: async () => github(await find("github")),
  };
}
