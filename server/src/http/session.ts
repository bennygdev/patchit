import type { MiddlewareHandler } from "hono";
import { apiError, MESSAGES } from "./errors.ts";
import { isApiPath } from "./headers.ts";
import { newSecret, SECRET_PATTERN, sameSecret } from "./secrets.ts";

// Each use of the launch token mints a session; the oldest go first past this (default)
export const MAX_SESSIONS = 32;
// A page on another local port can toss extra cookies with our name; a few are checked
const MAX_COOKIE_VALUES = 8;

export type Sessions = {
  readonly cookieName: string;
  exchange(token: string): string | null;
  isValid(cookieHeader: string | undefined): boolean;
  // Everything the log must never print
  secrets(): readonly string[];
};

export function sessionCookieName(port: number): string {
  return `patchit_session_${port}`;
}

export function cookieValues(header: string | undefined, name: string): string[] {
  if (header === undefined) return [];
  const values: string[] = [];
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    if (SECRET_PATTERN.test(value)) values.push(value);
    if (values.length === MAX_COOKIE_VALUES) break;
  }
  return values;
}

// DESIGN.md §13.5: sessions live in memory only and end when patchit stops
export function createSessions(port: number, launchToken: string): Sessions {
  if (!SECRET_PATTERN.test(launchToken)) throw new TypeError("The launch token must be 32 bytes.");
  const cookieName = sessionCookieName(port);
  const ids: string[] = [];

  return {
    cookieName,
    exchange(token) {
      if (!SECRET_PATTERN.test(token) || !sameSecret(token, launchToken)) return null;
      const id = newSecret();
      ids.push(id);
      if (ids.length > MAX_SESSIONS) ids.shift();
      return id;
    },
    isValid(cookieHeader) {
      let found = false;
      for (const value of cookieValues(cookieHeader, cookieName)) {
        for (const id of ids) found = sameSecret(value, id) || found;
      }
      return found;
    },
    secrets: () => [launchToken, ...ids],
  };
}

export function sessionCookie(cookieName: string, id: string): string {
  return `${cookieName}=${id}; HttpOnly; SameSite=Strict; Path=/`;
}

// DESIGN.md §13.7: nothing under /api is session-less
export function sessionGuard(sessions: Sessions): MiddlewareHandler {
  return async (c, next) => {
    if (isApiPath(c.req.path) && !sessions.isValid(c.req.header("cookie"))) {
      return apiError("no_session", MESSAGES.noSession);
    }
    await next();
  };
}
