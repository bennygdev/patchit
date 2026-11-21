import { z } from "zod";
import { isoTime } from "../api/common.ts";

// GitHub's tokens use only these characters, so nothing else ever reaches a header
export const TOKEN_PATTERN = /^[A-Za-z0-9_]{1,1024}$/;
const tokenValue = z.string().regex(TOKEN_PATTERN);

export const storedToken = z.strictObject({
  kind: z.enum(["app", "pat"]),
  accessToken: tokenValue,
  refreshToken: tokenValue.optional(),
  accessExpiresAt: isoTime.optional(),
  refreshExpiresAt: isoTime.optional(),
});
export type StoredToken = z.infer<typeof storedToken>;

export type StoreWrite =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "unavailable" | "managed_externally" | "too_large" };

// The narrow view of the key store this module needs, for the one name `github`
export type GithubTokenStore = {
  readonly get: () => Promise<string | null>;
  readonly set: (value: string) => Promise<StoreWrite>;
  readonly delete: () => Promise<StoreWrite>;
  readonly writable: () => Promise<boolean>;
};

const USER_TOKEN_PREFIX = "ghu_";

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// DESIGN.md §11.1: the env variable and secret file hold a bare token, not JSON
export function parseStoredToken(raw: string): StoredToken | null {
  const text = raw.trim();
  if (text.startsWith("{")) {
    const parsed = storedToken.safeParse(parseJson(text));
    return parsed.success ? parsed.data : null;
  }
  if (!TOKEN_PATTERN.test(text)) return null;
  return { kind: text.startsWith(USER_TOKEN_PREFIX) ? "app" : "pat", accessToken: text };
}

export function serializeToken(token: StoredToken): string {
  return JSON.stringify(storedToken.parse(token));
}
