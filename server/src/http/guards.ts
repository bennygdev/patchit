import type { MiddlewareHandler } from "hono";
import { apiError, MESSAGES } from "./errors.ts";
import { isApiPath } from "./headers.ts";

const METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD"]);
const WRITE_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH"]);
const JSON_TYPE = /^application\/json(?:\s*;\s*charset=(?:utf-8|"utf-8"))?$/i;

export function allowedHosts(port: number): readonly string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

// DESIGN.md §13.2: exact Host values only, which stops DNS rebinding
export function hostGuard(port: number): MiddlewareHandler {
  const hosts: ReadonlySet<string> = new Set(allowedHosts(port));
  return async (c, next) => {
    const host = c.req.header("host");
    // An absolute-form request line could name a host other than the Host header
    if (host === undefined || !hosts.has(host) || new URL(c.req.url).host !== host) {
      return apiError("forbidden_host", MESSAGES.forbiddenHost);
    }
    await next();
  };
}

// DESIGN.md §13.5: OPTIONS (a CORS preflight) and unknown methods get 405, never CORS
export function methodGuard(): MiddlewareHandler {
  return async (c, next) => {
    if (!METHODS.has(c.req.method)) {
      return apiError("method_not_allowed", MESSAGES.methodNotAllowed);
    }
    await next();
  };
}

// DESIGN.md §13.3: writes need our exact Origin; /api needs Sec-Fetch-Site same-origin
export function originGuard(port: number): MiddlewareHandler {
  const origins: ReadonlySet<string> = new Set(allowedHosts(port).map((h) => `http://${h}`));
  return async (c, next) => {
    const origin = c.req.header("origin");
    const matches = origin !== undefined && origins.has(origin);
    const sameAsHost = matches && origin === `http://${c.req.header("host")}`;
    const originOk = origin === undefined ? SAFE_METHODS.has(c.req.method) : sameAsHost;
    const site = c.req.header("sec-fetch-site");
    const siteOk = !isApiPath(c.req.path) || site === undefined || site === "same-origin";
    if (!originOk || !siteOk) return apiError("forbidden_origin", MESSAGES.forbiddenOrigin);
    await next();
  };
}

function hasBody(headers: Headers): boolean {
  const length = headers.get("content-length");
  return headers.has("transfer-encoding") || (length !== null && length.trim() !== "0");
}

// DESIGN.md §13.4: JSON-only writes force a preflight in browsers, which is never answered
export function contentTypeGuard(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    if (WRITE_METHODS.has(method)) {
      const type = c.req.header("content-type")?.trim() ?? "";
      const encoding = c.req.header("content-encoding")?.trim().toLowerCase() ?? "identity";
      if (!JSON_TYPE.test(type) || encoding !== "identity") {
        const message = "Send the body as uncompressed JSON, with Content-Type: application/json.";
        return apiError("unsupported_media_type", message);
      }
    } else if (method === "DELETE" && hasBody(c.req.raw.headers)) {
      return apiError("invalid_request", "A DELETE request takes no body.");
    }
    await next();
  };
}
