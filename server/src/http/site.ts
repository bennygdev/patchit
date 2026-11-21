import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { MiddlewareHandler } from "hono";
import { apiError, MESSAGES } from "./errors.ts";
import { isApiPath } from "./headers.ts";

export type SiteFile = { readonly body: Uint8Array<ArrayBuffer>; readonly type: string };
// URL paths ("/assets/index-1a2b.js") to the built files, read once at start-up
export type Site = ReadonlyMap<string, SiteFile>;
export type SiteLoad = { ok: true; site: Site } | { ok: false; reason: string };

const MAX_FILES = 2000;
const MAX_BYTES = 64 * 1024 * 1024;
const IMMUTABLE = "public, max-age=31536000, immutable";
const INDEX = "/index.html";

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

export const NOT_BUILT =
  "The web app isn't built. Run pnpm --filter @patchit/web build, then start patchit again.";

type Walk = { readonly root: string; readonly files: Map<string, SiteFile>; bytes: number };

// Only regular files are served: links and anything else in the folder are left out
async function collect(walk: Walk, dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collect(walk, full);
    } else if (entry.isFile()) {
      const body = new Uint8Array(await readFile(full));
      walk.bytes += body.byteLength;
      if (walk.files.size >= MAX_FILES || walk.bytes > MAX_BYTES) throw new RangeError("too large");
      const urlPath = `/${path.relative(walk.root, full).split(path.sep).join("/")}`;
      const type = TYPES[path.extname(entry.name).toLowerCase()] ?? "application/octet-stream";
      walk.files.set(urlPath, { body, type });
    }
  }
}

export async function loadSite(root: string): Promise<SiteLoad> {
  const walk: Walk = { root, files: new Map(), bytes: 0 };
  try {
    await collect(walk, root);
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "too large" };
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    return { ok: false, reason: missing ? "not built" : "unreadable" };
  }
  if (!walk.files.has(INDEX)) return { ok: false, reason: "not built" };
  return { ok: true, site: walk.files };
}

function serve(file: SiteFile, urlPath: string): Response {
  // DESIGN.md §13.6: hashed assets never change; index.html and the rest are checked each time
  const cache = urlPath.startsWith("/assets/") ? IMMUTABLE : "no-cache";
  return new Response(file.body, {
    headers: { "content-type": file.type, "cache-control": cache },
  });
}

function wantsPage(accept: string | undefined): boolean {
  return accept?.toLowerCase().includes("text/html") ?? false;
}

// web/dist, with the SPA's index.html for navigations; /api never falls through to it
export function siteHandler(site: Site | null): MiddlewareHandler {
  return async (c, next) => {
    const urlPath = c.req.path;
    if (isApiPath(urlPath)) return next();
    if (site === null) return apiError("not_found", NOT_BUILT);
    const wanted = urlPath === "/" ? INDEX : urlPath;
    const file = site.get(wanted);
    if (file !== undefined) return serve(file, wanted);
    const index = site.get(INDEX);
    if (index !== undefined && wantsPage(c.req.header("accept"))) return serve(index, INDEX);
    return next();
  };
}

// The last handler: unknown API paths are 404; other paths take only GET and HEAD
export const fallback: MiddlewareHandler = async (c) => {
  if (isApiPath(c.req.path) || c.req.method === "GET" || c.req.method === "HEAD") {
    return apiError("not_found", MESSAGES.notFound);
  }
  return apiError("method_not_allowed", MESSAGES.methodNotAllowed);
};
