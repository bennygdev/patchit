import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { errorResponse } from "@patchit/core/api/errors";
import { z } from "zod";
import { type App, createApp } from "./app.ts";
import { appInfoRoute } from "./app-info.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "./routes.ts";
import { newSecret } from "./secrets.ts";
import { loadSite, type Site } from "./site.ts";

export const PORT = 7824;
export const HOST = `127.0.0.1:${PORT}`;
export const ORIGIN = `http://${HOST}`;
export const FIXTURE_WEB = fileURLToPath(new URL("../../test/fixtures/web/", import.meta.url));

const echo = z.strictObject({ text: z.string().max(20) });

// Routes that exist only in tests, to show that every route inherits every rule
export function testRoutes(): ApiRoute[] {
  const write = (method: "POST" | "PUT" | "PATCH") =>
    writeRoute({
      method,
      path: "/api/test/echo",
      params: noParams,
      query: noQuery,
      body: echo,
      handle: ({ c, body }) => c.json(body),
    });
  return [
    appInfoRoute({
      version: "0.1.0",
      mode: "npx",
      platform: "linux",
      features: async () => ({ githubApp: false, keychain: true, history: true }),
    }),
    write("POST"),
    write("PUT"),
    write("PATCH"),
    readRoute({
      method: "DELETE",
      path: "/api/test/echo",
      params: noParams,
      query: noQuery,
      handle: ({ c }) => c.body(null, 204),
    }),
    writeRoute({
      method: "POST",
      path: "/api/test/upload",
      params: noParams,
      query: noQuery,
      body: z.strictObject({ data: z.string() }),
      limit: "upload",
      handle: ({ c, body }) => c.json({ size: body.data.length }),
    }),
    readRoute({
      method: "GET",
      path: "/api/test/items/:id",
      params: z.strictObject({ id: z.uuid() }),
      query: z.strictObject({ scan: z.enum(["latest", "first"]).optional() }),
      handle: ({ c, params, query }) => c.json({ id: params.id, scan: query.scan ?? null }),
    }),
    readRoute({
      method: "GET",
      path: "/api/test/cors",
      params: noParams,
      query: noQuery,
      handle: ({ c }) => {
        c.header("access-control-allow-origin", "*");
        return c.json({ ok: true });
      },
    }),
  ];
}

export type TestApp = {
  readonly app: App;
  readonly token: string;
  readonly lines: string[];
  // A request as patchit's own tab sends it: our Host, and our Origin on writes
  call(path: string, init?: RequestInit): Promise<Response>;
  // Swaps the launch token for a session; returns the Cookie header value
  login(): Promise<string>;
};

let fixtureSite: Site | null = null;

export async function fixture(): Promise<Site> {
  if (fixtureSite !== null) return fixtureSite;
  const loaded = await loadSite(FIXTURE_WEB);
  assert.ok(loaded.ok, "the web fixture loads");
  fixtureSite = loaded.site;
  return fixtureSite;
}

export async function testApp(extra: { routes?: ApiRoute[]; site?: Site | null } = {}) {
  const token = newSecret();
  const lines: string[] = [];
  const site = extra.site === undefined ? await fixture() : extra.site;
  const routes = extra.routes ?? testRoutes();
  const app = createApp({
    port: PORT,
    launchToken: token,
    routes,
    site,
    write: (l) => lines.push(l),
  });
  const call = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has("host")) headers.set("host", HOST);
    const method = init.method ?? "GET";
    if (method !== "GET" && method !== "HEAD" && !headers.has("origin")) {
      headers.set("origin", ORIGIN);
    }
    return Promise.resolve(app.hono.request(`${ORIGIN}${path}`, { ...init, headers }));
  };
  const login = async () => {
    const res = await call(`/?token=${token}`, { headers: { "sec-fetch-site": "none" } });
    assert.equal(res.status, 303);
    const cookie = res.headers.get("set-cookie") ?? "";
    return cookie.split(";")[0] ?? "";
  };
  const result: TestApp = { app, token, lines, call, login };
  return result;
}

export const JSON_HEADERS = { "content-type": "application/json" };

// Every failure is §16.2's shape; returns its code
export async function errorCode(res: Response): Promise<string> {
  const body = errorResponse.parse(await res.json());
  return body.error.code;
}
