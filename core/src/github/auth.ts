import { failure, type GithubFailure, MESSAGES } from "./failures.ts";
import { refreshAccessToken, type TokenGrant } from "./oauth.ts";
import { errorText } from "./scrub.ts";
import {
  type GithubTokenStore,
  parseStoredToken,
  type StoredToken,
  type StoreWrite,
  serializeToken,
  TOKEN_PATTERN,
} from "./token.ts";

// DESIGN.md §11.4: refresh when the access token has under 5 minutes left
export const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export type AccessToken = {
  readonly ok: true;
  readonly token: string;
  readonly kind: StoredToken["kind"];
};

export type Saved = { readonly ok: true } | GithubFailure;

export type GithubConnection = {
  readonly connected: boolean;
  readonly method: StoredToken["kind"] | null;
  readonly accessExpiresAt: string | null;
  readonly refreshExpiresAt: string | null;
};

// What the REST client needs: a token, and a fresh one after GitHub answers 401
export type TokenSource = {
  readonly accessToken: () => Promise<AccessToken | GithubFailure>;
  readonly afterUnauthorized: (rejected: string) => Promise<AccessToken | GithubFailure>;
};

export type GithubAuth = TokenSource & {
  readonly connection: () => Promise<GithubConnection>;
  readonly saveGrant: (grant: TokenGrant) => Promise<Saved>;
  readonly savePat: (token: string) => Promise<Saved>;
  readonly disconnect: () => Promise<Saved>;
  readonly canStore: () => Promise<boolean>;
};

export type GithubAuthDeps = {
  readonly store: GithubTokenStore;
  readonly oauthFetch: typeof fetch;
  readonly clientId: () => string | null;
  readonly now: () => number;
};

const NOT_CONNECTED: GithubConnection = {
  connected: false,
  method: null,
  accessExpiresAt: null,
  refreshExpiresAt: null,
};

const WRITE_MESSAGES: Readonly<Record<Exclude<StoreWrite, { ok: true }>["reason"], string>> = {
  unavailable: MESSAGES.storeUnavailable,
  managed_externally: MESSAGES.managed,
  too_large: "The GitHub token is too large for the key store.",
};

function passed(at: string | undefined, now: number, margin = 0): boolean {
  return at !== undefined && Date.parse(at) - now <= margin;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function granted(token: StoredToken): AccessToken {
  return { ok: true, token: token.accessToken, kind: token.kind };
}

// A refresh token past its date, or an expired access token with none, means signed out
function signedOut(token: StoredToken, now: number): boolean {
  if (passed(token.refreshExpiresAt, now)) return true;
  return token.refreshToken === undefined && passed(token.accessExpiresAt, now);
}

export function createGithubAuth(deps: GithubAuthDeps): GithubAuth {
  const { store } = deps;
  let refreshing: Promise<AccessToken | GithubFailure> | null = null;

  async function write(action: () => Promise<StoreWrite>, secrets: string[]): Promise<Saved> {
    try {
      const result = await action();
      return result.ok
        ? result
        : failure(
            result.reason === "managed_externally" ? "managed_externally" : "store_unavailable",
            WRITE_MESSAGES[result.reason],
          );
    } catch (error) {
      const detail = errorText(error, secrets);
      return failure("store_unavailable", MESSAGES.storeUnavailable, { detail, secrets });
    }
  }

  async function load(): Promise<StoredToken | GithubFailure> {
    let raw: string | null;
    try {
      raw = await store.get();
    } catch (error) {
      const detail = errorText(error, []);
      return failure("store_unavailable", MESSAGES.storeUnavailable, { detail });
    }
    if (raw === null) return failure("not_connected", MESSAGES.notConnected);
    const token = parseStoredToken(raw);
    if (token === null) {
      return failure(
        "sign_in_again",
        "The saved GitHub token couldn't be read. Connect GitHub again.",
      );
    }
    return token;
  }

  // Deletes only the token that failed, so a newer sign-in is never thrown away
  async function forget(dead: StoredToken): Promise<GithubFailure> {
    const current = await load();
    if (!("ok" in current) && current.accessToken === dead.accessToken) {
      await write(() => store.delete(), [dead.accessToken, dead.refreshToken ?? ""]);
    }
    return failure("sign_in_again", MESSAGES.signInAgain);
  }

  async function saveGrant(grant: TokenGrant): Promise<Saved> {
    const now = deps.now();
    const token: StoredToken = {
      kind: "app",
      accessToken: grant.accessToken,
      ...(grant.refreshToken === undefined ? {} : { refreshToken: grant.refreshToken }),
      ...(grant.expiresIn === undefined
        ? {}
        : { accessExpiresAt: iso(now + grant.expiresIn * 1000) }),
      ...(grant.refreshExpiresIn === undefined
        ? {}
        : { refreshExpiresAt: iso(now + grant.refreshExpiresIn * 1000) }),
    };
    const secrets = [grant.accessToken, grant.refreshToken ?? ""];
    return write(() => store.set(serializeToken(token)), secrets);
  }

  // Refresh tokens are single use, so one refresh runs at a time and later callers share it
  async function refresh(seen: string, forced: boolean): Promise<AccessToken | GithubFailure> {
    const token = await load();
    if ("ok" in token) return token;
    const now = deps.now();
    if (token.accessToken !== seen) return granted(token);
    if (!forced && !passed(token.accessExpiresAt, now, REFRESH_MARGIN_MS)) return granted(token);
    const usable = !forced && !passed(token.accessExpiresAt, now);
    if (token.kind === "pat" || token.refreshToken === undefined) {
      return usable ? granted(token) : failure("token_rejected", MESSAGES.rejected);
    }
    if (passed(token.refreshExpiresAt, now)) return usable ? granted(token) : forget(token);
    const clientId = deps.clientId();
    if (clientId === null) {
      return usable ? granted(token) : failure("github_app_not_configured", MESSAGES.notConfigured);
    }
    const answer = await refreshAccessToken(deps.oauthFetch, clientId, token.refreshToken);
    if (answer.kind === "rejected") return forget(token);
    if (answer.kind === "unreachable") return usable ? granted(token) : answer.failure;
    const saved = await saveGrant(answer.grant);
    if (!saved.ok) return saved;
    return { ok: true, token: answer.grant.accessToken, kind: "app" };
  }

  function refreshOnce(seen: string, forced: boolean): Promise<AccessToken | GithubFailure> {
    if (refreshing === null) {
      refreshing = refresh(seen, forced).finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  }

  return {
    async accessToken() {
      const token = await load();
      if ("ok" in token) return token;
      const now = deps.now();
      if (signedOut(token, now)) return forget(token);
      if (token.kind === "app" && passed(token.accessExpiresAt, now, REFRESH_MARGIN_MS)) {
        return refreshOnce(token.accessToken, false);
      }
      return granted(token);
    },
    async afterUnauthorized(rejected) {
      return refreshOnce(rejected, true);
    },
    async connection() {
      const token = await load();
      if ("ok" in token || signedOut(token, deps.now())) return NOT_CONNECTED;
      return {
        connected: true,
        method: token.kind,
        accessExpiresAt: token.accessExpiresAt ?? null,
        refreshExpiresAt: token.refreshExpiresAt ?? null,
      };
    },
    saveGrant,
    async savePat(value) {
      const accessToken = value.trim();
      if (!TOKEN_PATTERN.test(accessToken)) return failure("token_rejected", MESSAGES.rejected);
      return write(() => store.set(serializeToken({ kind: "pat", accessToken })), [accessToken]);
    },
    async disconnect() {
      return write(() => store.delete(), []);
    },
    async canStore() {
      try {
        return await store.writable();
      } catch {
        return false;
      }
    },
  };
}
