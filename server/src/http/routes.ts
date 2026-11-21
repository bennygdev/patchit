import type { Context, Hono } from "hono";
import { z } from "zod";
import { BODY_LIMITS, type BodyLimit, readJsonBody } from "./body.ts";
import { apiError, MESSAGES } from "./errors.ts";
import { invalidInput } from "./issues.ts";

export type ReadMethod = "GET" | "DELETE";
export type WriteMethod = "POST" | "PUT" | "PATCH";
export type ApiPath = `/api/${string}`;

export type RouteInput<P, Q, B> = {
  readonly c: Context;
  readonly params: P;
  readonly query: Q;
  readonly body: B;
};
type Handle<P, Q, B> = (input: RouteInput<P, Q, B>) => Response | Promise<Response>;

type Shape<P, Q> = {
  readonly path: ApiPath;
  readonly params: z.ZodType<P>;
  readonly query: z.ZodType<Q>;
};

export type ReadRouteDef<P, Q> = Shape<P, Q> & {
  readonly method: ReadMethod;
  readonly handle: Handle<P, Q, null>;
};

export type WriteRouteDef<P, Q, B> = Shape<P, Q> & {
  readonly method: WriteMethod;
  readonly body: z.ZodType<B>;
  readonly limit?: BodyLimit;
  readonly handle: Handle<P, Q, B>;
};

// What the app mounts: every input is checked before run sees it
export type ApiRoute = {
  readonly method: ReadMethod | WriteMethod;
  readonly path: ApiPath;
  readonly bodyLimit: number | null;
  readonly run: (c: Context, body: unknown) => Promise<Response>;
};

// For routes with no path parameters or no query string: anything sent is refused
export const noParams = z.strictObject({});
export const noQuery = z.strictObject({});

type Checked<P, Q> = { ok: true; params: P; query: Q } | { ok: false; response: Response };

function checkInput<P, Q>(c: Context, shape: Shape<P, Q>): Checked<P, Q> {
  const params = shape.params.safeParse(c.req.param());
  if (!params.success) return { ok: false, response: invalidInput(params.error, "params") };
  const search = new URL(c.req.url).searchParams;
  if (new Set(search.keys()).size !== search.size) {
    const message = "A query parameter is given twice. Send each one once.";
    return { ok: false, response: apiError("invalid_request", message) };
  }
  const query = shape.query.safeParse(Object.fromEntries(search));
  if (!query.success) return { ok: false, response: invalidInput(query.error, "query") };
  return { ok: true, params: params.data, query: query.data };
}

export function readRoute<P, Q>(def: ReadRouteDef<P, Q>): ApiRoute {
  return {
    method: def.method,
    path: def.path,
    bodyLimit: null,
    run: async (c) => {
      const input = checkInput(c, def);
      if (!input.ok) return input.response;
      return def.handle({ c, params: input.params, query: input.query, body: null });
    },
  };
}

export function writeRoute<P, Q, B>(def: WriteRouteDef<P, Q, B>): ApiRoute {
  return {
    method: def.method,
    path: def.path,
    bodyLimit: BODY_LIMITS[def.limit ?? "default"],
    run: async (c, raw) => {
      const input = checkInput(c, def);
      if (!input.ok) return input.response;
      const body = def.body.safeParse(raw);
      if (!body.success) return invalidInput(body.error, "body");
      return def.handle({ c, params: input.params, query: input.query, body: body.data });
    },
  };
}

// Runs after the guards; a known path with another method answers 405
export function mountRoutes(app: Hono, routes: readonly ApiRoute[]): void {
  const methodsByPath = new Map<string, Set<string>>();
  for (const route of routes) {
    const methods = methodsByPath.get(route.path) ?? new Set<string>();
    if (!route.path.startsWith("/api/") || methods.has(route.method)) {
      throw new TypeError(`Route ${route.method} ${route.path} is outside /api or given twice`);
    }
    methods.add(route.method);
    methodsByPath.set(route.path, methods);
    app.on(route.method, route.path, async (c) => {
      if (route.bodyLimit === null) return route.run(c, null);
      const read = await readJsonBody(c.req.raw, route.bodyLimit);
      return read.ok ? route.run(c, read.value) : read.response;
    });
  }
  for (const path of methodsByPath.keys()) {
    app.all(path, () => apiError("method_not_allowed", MESSAGES.methodNotAllowed));
  }
}
