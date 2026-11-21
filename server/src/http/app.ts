import { Hono, type MiddlewareHandler } from "hono";
import { apiError, MESSAGES } from "./errors.ts";
import { contentTypeGuard, hostGuard, methodGuard, originGuard } from "./guards.ts";
import { isApiPath, secureHeaders } from "./headers.ts";
import { launchHandler } from "./launch.ts";
import { createLog, type Log } from "./log.ts";
import { type ApiRoute, mountRoutes } from "./routes.ts";
import { createSessions, sessionGuard } from "./session.ts";
import { fallback, type Site, siteHandler } from "./site.ts";

export type AppOptions = {
  // The port the browser uses, which Host, Origin and the cookie name are checked against
  readonly port: number;
  readonly launchToken: string;
  readonly routes: readonly ApiRoute[];
  readonly site: Site | null;
  readonly write: (line: string) => void;
  readonly now?: () => number;
};

export type App = { readonly hono: Hono; readonly log: Log };

// Headers go on every answer, errors included; the request line is logged without its query
function respond(log: Log, now: () => number): MiddlewareHandler {
  return async (c, next) => {
    const started = now();
    await next();
    secureHeaders(c.res.headers, isApiPath(c.req.path));
    log.request(c.req.method, new URL(c.req.url).pathname, c.res.status, now() - started);
  };
}

// DESIGN.md §13: the guards run in this order on every request, before any route
export function createApp(options: AppOptions): App {
  if (!Number.isInteger(options.port) || options.port < 1024 || options.port > 65535) {
    throw new RangeError("The app needs the port it listens on, 1024 to 65535.");
  }
  const sessions = createSessions(options.port, options.launchToken);
  const log = createLog(options.write, sessions.secrets);
  const hono = new Hono();

  hono.use(respond(log, options.now ?? performance.now.bind(performance)));
  hono.use(hostGuard(options.port));
  hono.use(methodGuard());
  hono.use(originGuard(options.port));
  hono.use(contentTypeGuard());
  hono.use(sessionGuard(sessions));
  mountRoutes(hono, options.routes);
  hono.get("/", launchHandler(sessions));
  hono.get("*", siteHandler(options.site));
  hono.all("*", fallback);

  hono.notFound(() => apiError("not_found", MESSAGES.notFound));
  hono.onError((error, c) => {
    log.error(`${c.req.method} ${new URL(c.req.url).pathname}`, error);
    return apiError("internal_error", MESSAGES.internal);
  });
  return { hono, log };
}
