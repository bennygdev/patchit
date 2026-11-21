import { type GithubApp, resolveApp } from "@patchit/core/github/app";
import { createGithubAuth, type GithubAuth } from "@patchit/core/github/auth";
import { createGithubClient, type GithubClient } from "@patchit/core/github/client";
import { createDeviceFlows, type DeviceFlows, type Sleep } from "@patchit/core/github/device-flow";
import type { GithubTokenStore, StoreWrite } from "@patchit/core/github/token";
import type { KeyDone, KeyStore } from "@patchit/core/keys/store";
import type { Net } from "@patchit/core/net/client";
import type { SettingsService } from "./settings.ts";

// The narrow view of the key store the GitHub module needs, for the one name `github`
export function githubTokenStore(keys: KeyStore): GithubTokenStore {
  const written = (done: KeyDone): StoreWrite => {
    if (done.ok) return done;
    if (done.reason === "managed") return { ok: false, reason: "managed_externally" };
    if (done.reason === "too_large_for_keychain") return { ok: false, reason: "too_large" };
    return { ok: false, reason: "unavailable" };
  };
  return {
    async get() {
      const used = await keys.useGithubToken();
      if (used.ok) return JSON.stringify(used.value);
      if (used.reason === "not_set") return null;
      // Unreadable JSON makes the module say "Connect GitHub again"
      if (used.reason === "corrupt") return "{}";
      throw new Error(used.message);
    },
    set: async (value) => written(await keys.setGithubToken(JSON.parse(value))),
    delete: async () => written(await keys.delete("github")),
    writable: async () => (await keys.has("github")).writable,
  };
}

export type GithubServices = {
  readonly auth: GithubAuth;
  readonly client: GithubClient;
  readonly flows: DeviceFlows;
  readonly apiFetch: typeof fetch;
  app(): GithubApp | null;
  connected(): Promise<boolean>;
};

export type GithubOptions = {
  readonly keys: KeyStore;
  readonly net: Net;
  readonly settings: SettingsService;
  readonly now: () => number;
  readonly newId: () => string;
  readonly sleep: Sleep;
  readonly log: (line: string) => void;
};

// DESIGN.md §11.4: the app comes from settings, else the project's own; the login goes in settings
export function createGithubServices(options: GithubOptions): GithubServices {
  const { net, settings, now } = options;
  const app = () => resolveApp(settings.current().github);
  const clientId = () => app()?.clientId ?? null;
  const oauthFetch = net.forPurpose("github-oauth");
  const apiFetch = net.forPurpose("github-api");
  const auth = createGithubAuth({
    store: githubTokenStore(options.keys),
    oauthFetch,
    clientId,
    now,
  });
  const client = createGithubClient({
    apiFetch,
    tarballFetch: net.forPurpose("github-tarball"),
    auth,
    now,
  });
  const flows = createDeviceFlows({
    oauthFetch,
    auth,
    getUser: client.getUser,
    clientId,
    now,
    sleep: options.sleep,
    newId: options.newId,
    log: options.log,
    onConnected: async (login) => {
      await settings.update((s) => ({ ...s, github: { ...s.github, login } }));
    },
  });
  return {
    auth,
    client,
    flows,
    apiFetch,
    app,
    connected: async () => (await auth.connection()).connected,
  };
}
