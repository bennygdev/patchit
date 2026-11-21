import type { z } from "zod";
import type { TokenSource } from "./auth.ts";
import { failure, type GithubFailure, MESSAGES, netFailure, statusFailure } from "./failures.ts";
import { apiUrl } from "./names.ts";

// DESIGN.md §11.4: one pinned REST version; fields patchit reads are the same in 2022-11-28
export const API_VERSION = "2026-03-10";
export const JSON_MEDIA = "application/vnd.github+json";
export const PER_PAGE = 100;

export type Got = { readonly ok: true; readonly response: Response } | GithubFailure;

export type Read = { readonly ok: true; readonly text: string; readonly link: string | null };

export type Pages = {
  readonly ok: true;
  readonly items: unknown[];
  readonly truncated: boolean;
};

export type Rest = {
  readonly get: (url: string, accept?: string) => Promise<Got>;
  readonly getJson: <T>(
    url: string,
    schema: z.ZodType<T>,
  ) => Promise<{ ok: true; value: T } | GithubFailure>;
  readonly getText: (url: string, accept: string) => Promise<Read | GithubFailure>;
  readonly pages: (
    segments: readonly string[],
    pick: (body: unknown) => unknown[] | null,
    cap: number,
  ) => Promise<Pages | GithubFailure>;
};

function discard(response: Response): void {
  response.body?.cancel().catch(() => undefined);
}

// GitHub's Link header: only whether a rel="next" entry exists is read, never its URL
export function hasNextPage(link: string | null): boolean {
  if (link === null) return false;
  return link.split(",").some((entry) => {
    const rel = /;\s*rel="?([^";]*)"?/.exec(entry)?.[1];
    return rel?.split(/\s+/).includes("next") === true;
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createRest(fetchFor: typeof fetch, tokens: TokenSource, now: () => number): Rest {
  async function send(url: string, token: string, accept: string): Promise<Got> {
    try {
      const headers = {
        accept,
        authorization: `Bearer ${token}`,
        "x-github-api-version": API_VERSION,
      };
      return { ok: true, response: await fetchFor(url, { headers }) };
    } catch (error) {
      return netFailure(error, [token]);
    }
  }

  // DESIGN.md §11.4: a 401 refreshes once and retries once
  async function get(url: string, accept = JSON_MEDIA): Promise<Got> {
    const first = await tokens.accessToken();
    if (!first.ok) return first;
    let sent = await send(url, first.token, accept);
    if (sent.ok && sent.response.status === 401) {
      discard(sent.response);
      const second = await tokens.afterUnauthorized(first.token);
      if (!second.ok) return second;
      sent = await send(url, second.token, accept);
    }
    if (!sent.ok || sent.response.ok) return sent;
    discard(sent.response);
    return statusFailure(sent.response, now());
  }

  async function getText(url: string, accept: string): Promise<Read | GithubFailure> {
    const got = await get(url, accept);
    if (!got.ok) return got;
    try {
      const link = got.response.headers.get("link");
      return { ok: true, text: await got.response.text(), link };
    } catch (error) {
      return netFailure(error, []);
    }
  }

  async function getJson<T>(url: string, schema: z.ZodType<T>) {
    const read = await getText(url, JSON_MEDIA);
    if (!read.ok) return read;
    const parsed = schema.safeParse(parseJson(read.text));
    if (!parsed.success) return failure("upstream", MESSAGES.shape);
    return { ok: true as const, value: parsed.data };
  }

  // Page URLs are built here, so a Link header can't send the token anywhere new
  async function pages(
    segments: readonly string[],
    pick: (body: unknown) => unknown[] | null,
    cap: number,
  ): Promise<Pages | GithubFailure> {
    const items: unknown[] = [];
    const maxPages = Math.max(1, Math.ceil(cap / PER_PAGE));
    for (let page = 1; page <= maxPages; page++) {
      const url = apiUrl(segments, { per_page: String(PER_PAGE), page: String(page) });
      const read = await getText(url, JSON_MEDIA);
      if (!read.ok) return read;
      const found = pick(parseJson(read.text));
      if (found === null) return failure("upstream", MESSAGES.shape);
      items.push(...found);
      const next = found.length > 0 && hasNextPage(read.link);
      if (items.length >= cap || !next) {
        return { ok: true, items: items.slice(0, cap), truncated: items.length > cap || next };
      }
    }
    return { ok: true, items, truncated: true };
  }

  return { get, getJson, getText, pages };
}
