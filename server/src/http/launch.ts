import { launchQuery } from "@patchit/core/api/app";
import type { MiddlewareHandler } from "hono";
import { MESSAGES } from "./errors.ts";
import { NO_STORE } from "./headers.ts";
import { type Sessions, sessionCookie } from "./session.ts";

// DESIGN.md §13.3: a typed or terminal-opened URL is "none"; other sites can't even try tokens
const LAUNCH_SITES: ReadonlySet<string> = new Set(["none", "same-origin"]);

function refused(): Response {
  return new Response(`${MESSAGES.noSession}\n`, {
    status: 403,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": NO_STORE },
  });
}

// DESIGN.md §13.5: GET /?token= swaps the launch token for a session cookie, then 303 to /
export function launchHandler(sessions: Sessions): MiddlewareHandler {
  return async (c, next) => {
    const search = new URL(c.req.url).searchParams;
    if (!search.has("token")) return next();
    const site = c.req.header("sec-fetch-site");
    if (site !== undefined && !LAUNCH_SITES.has(site)) return refused();
    const query = launchQuery.safeParse({ token: search.get("token") });
    if (search.size !== 1 || !query.success) return refused();
    const id = sessions.exchange(query.data.token);
    if (id === null) return refused();
    return new Response(null, {
      status: 303,
      headers: {
        location: "/",
        "set-cookie": sessionCookie(sessions.cookieName, id),
        "cache-control": NO_STORE,
      },
    });
  };
}
