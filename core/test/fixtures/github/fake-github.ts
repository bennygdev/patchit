import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FakeClock } from "./fakes.ts";

const read = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(import.meta.dirname, file), "utf8"));
const samples: Record<string, Record<string, unknown>> = {
  "user.json": read("user.json"),
  "repository.json": read("repository.json"),
  "installation.json": read("installation.json"),
};
const sample = (file: string): Record<string, unknown> => structuredClone(samples[file] ?? {});

export const CLIENT_ID = "Iv23liFakeClient01";
export const DEVICE_CODE = "3584d83530557fdd1f46af8289938c8ef79f9dc5";
export const USER_CODE = "WDJB-MJHT";
const ACCESS_SECONDS = 28800;
const REFRESH_SECONDS = 15897600;
const API = "https://api.github.com";

export type FakeRepo = { owner: string; name: string; private: boolean; sha: string };

export type FakeInstallation = {
  id: number;
  login: string;
  type: string;
  selection: "all" | "selected";
  repos: FakeRepo[];
  htmlUrl?: string;
};

export type Seen = { method: string; url: string; headers: Headers; body: string };

type Token = { kind: "app" | "pat"; expiresAt: number | null };

export type Answer = Record<string, unknown> | "grant" | Response;

export function repo(owner: string, name: string, isPrivate = true): FakeRepo {
  return { owner, name, private: isPrivate, sha: "4f1c2b9e8d7a6c5b4a39281706f5e4d3c2b1a090" };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  const all = { "content-type": "application/json; charset=utf-8", ...headers };
  return new Response(JSON.stringify(body), { status, headers: all });
}

const notFound = () => json(404, { message: "Not Found", status: "404" });

// A stand-in for github.com, api.github.com and codeload.github.com behind the real net client
export class FakeGithub {
  readonly requests: Seen[] = [];
  readonly secrets: string[] = [DEVICE_CODE];
  clientId = CLIENT_ID;
  deviceReply: Answer = {
    device_code: DEVICE_CODE,
    user_code: USER_CODE,
    verification_uri: "https://github.com/login/device",
    expires_in: 900,
    interval: 5,
  };
  poll: (count: number) => Answer = () => "grant";
  refreshReply: (() => Response) | null = null;
  polls = 0;
  login = "sam-lee";
  installations: FakeInstallation[] = [];
  hidden: FakeRepo[] = [];
  patRepos: FakeRepo[] = [];
  rateLimitedUntil: number | null = null;
  linkBase = API;
  linksExpired = false;
  tarballLocation: ((location: string) => string) | null = null;
  override: ((url: URL) => Response | null) | null = null;
  readonly #tokens = new Map<string, Token>();
  readonly #refresh = new Map<string, { access: string; expiresAt: number }>();
  readonly #links = new Map<string, number>();
  readonly #clock: FakeClock;
  #issued = 0;

  constructor(clock: FakeClock) {
    this.#clock = clock;
  }

  addPat(token: string): void {
    this.#tokens.set(token, { kind: "pat", expiresAt: null });
    this.secrets.push(token);
  }

  revoke(token: string): void {
    this.#tokens.delete(token);
  }

  issue(): { access: string; refresh: string } {
    this.#issued += 1;
    const access = `ghu_FakeAccess${this.#issued}x16cF2pQ9zL7mN3bV8`;
    const refresh = `ghr_FakeRefresh${this.#issued}k4Wq8sT1yU6oP0eR5aD2fG7hJ9`;
    const now = this.#clock.now();
    this.#tokens.set(access, { kind: "app", expiresAt: now + ACCESS_SECONDS * 1000 });
    this.#refresh.set(refresh, { access, expiresAt: now + REFRESH_SECONDS * 1000 });
    this.secrets.push(access, refresh);
    return { access, refresh };
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const request =
      input instanceof Request && init === undefined ? input : new Request(input, init);
    const body = request.method === "POST" ? await request.text() : "";
    const seen = { method: request.method, url: request.url, headers: request.headers, body };
    this.requests.push(seen);
    const url = new URL(request.url);
    if (url.origin === "https://github.com") return this.#oauth(url.pathname, body);
    if (url.origin === API) return this.#api(url, request.headers);
    if (url.origin === "https://codeload.github.com") return this.#codeload(url, request.headers);
    throw new TypeError(`fetch failed: the fake has no host ${url.host}`);
  };

  #grant(): Response {
    const { access, refresh } = this.issue();
    return json(200, {
      access_token: access,
      expires_in: ACCESS_SECONDS,
      refresh_token: refresh,
      refresh_token_expires_in: REFRESH_SECONDS,
      scope: "",
      token_type: "bearer",
    });
  }

  #answer(answer: Answer): Response {
    if (answer === "grant") return this.#grant();
    return answer instanceof Response ? answer : json(200, answer);
  }

  // Errors come back as JSON with HTTP 200 here; the code under test also reads 4xx bodies
  #oauth(path: string, body: string): Response {
    const form = new URLSearchParams(body);
    if (form.get("client_id") !== this.clientId) {
      return json(200, { error: "incorrect_client_credentials" });
    }
    if (path === "/login/device/code") return this.#answer(this.deviceReply);
    if (path !== "/login/oauth/access_token") return notFound();
    if (form.get("grant_type") === "refresh_token") return this.#refreshed(form);
    if (form.get("device_code") !== DEVICE_CODE)
      return json(200, { error: "incorrect_device_code" });
    this.polls += 1;
    return this.#answer(this.poll(this.polls));
  }

  #refreshed(form: URLSearchParams): Response {
    if (this.refreshReply !== null) return this.refreshReply();
    const used = this.#refresh.get(form.get("refresh_token") ?? "");
    if (used === undefined || used.expiresAt <= this.#clock.now()) {
      return json(200, {
        error: "bad_refresh_token",
        error_description: "The refresh token passed is incorrect or expired.",
      });
    }
    // Refresh tokens are single use, and the old access token stops working too
    this.#refresh.delete(form.get("refresh_token") ?? "");
    this.#tokens.delete(used.access);
    return this.#grant();
  }

  #caller(headers: Headers): Token | null {
    const value = headers.get("authorization") ?? "";
    const token = this.#tokens.get(value.replace(/^Bearer /, ""));
    if (token === undefined) return null;
    if (token.expiresAt !== null && token.expiresAt <= this.#clock.now()) return null;
    return token;
  }

  #visible(token: Token): FakeRepo[] {
    if (token.kind === "pat") return this.patRepos;
    return this.installations.flatMap((install) => install.repos);
  }

  #api(url: URL, headers: Headers): Response {
    const token = this.#caller(headers);
    if (token === null) return json(401, { message: "Bad credentials", status: "401" });
    if (this.rateLimitedUntil !== null) {
      const reset = String(Math.ceil(this.rateLimitedUntil / 1000));
      const limited = { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset };
      return json(403, { message: "API rate limit exceeded" }, limited);
    }
    const overridden = this.override?.(url) ?? null;
    if (overridden !== null) return overridden;
    const path = url.pathname;
    if (path === "/user") return json(200, { ...sample("user.json"), login: this.login });
    if (path === "/user/repos") return this.#page(url, this.#visible(token).map(repoJson), null);
    if (path === "/user/installations") {
      if (token.kind !== "app") return json(403, { message: "Forbidden" });
      return this.#page(url, this.installations.map(installationJson), "installations");
    }
    const listed = /^\/user\/installations\/(\d+)\/repositories$/.exec(path);
    if (listed !== null) {
      const install = this.installations.find((item) => String(item.id) === listed[1]);
      if (install === undefined || token.kind !== "app") return notFound();
      return this.#page(url, install.repos.map(repoJson), "repositories");
    }
    const [, , owner, name, action, ...rest] = path.split("/");
    const found = this.#visible(token).find((item) => item.owner === owner && item.name === name);
    if (found === undefined) return notFound();
    if (action === undefined) return json(200, repoJson(found));
    if (action === "commits") {
      if (headers.get("accept") !== "application/vnd.github.sha") return json(415, {});
      return rest.join("/") === "missing"
        ? json(422, { message: "No commit found" })
        : new Response(found.sha);
    }
    if (action === "tarball") {
      const link = `LinkToken${this.#links.size + 1}Zx81Qw`;
      this.#links.set(link, this.#clock.now());
      const codeload = `https://codeload.github.com/${owner}/${name}/legacy.tar.gz/${rest.join("/")}?token=${link}`;
      const location = this.tarballLocation?.(codeload) ?? codeload;
      this.secrets.push(link, codeload, location);
      return new Response(null, { status: 302, headers: { location } });
    }
    return notFound();
  }

  #codeload(url: URL, headers: Headers): Response {
    if (headers.has("authorization")) return json(400, { message: "unexpected credentials" });
    const issued = this.#links.get(url.searchParams.get("token") ?? "");
    const expired = issued === undefined || this.#clock.now() - issued > 5 * 60 * 1000;
    if (expired || this.linksExpired) return notFound();
    return new Response(`fake tarball of ${url.pathname}`, { status: 200 });
  }

  #page(url: URL, items: unknown[], key: string | null): Response {
    const perPage = Math.min(100, Number(url.searchParams.get("per_page") ?? "30"));
    const page = Number(url.searchParams.get("page") ?? "1");
    const slice = items.slice((page - 1) * perPage, page * perPage);
    const last = Math.max(1, Math.ceil(items.length / perPage));
    const link = (n: number) => `<${this.linkBase}${url.pathname}?per_page=${perPage}&page=${n}>`;
    const headers: Record<string, string> =
      page < last ? { link: `${link(page + 1)}; rel="next", ${link(last)}; rel="last"` } : {};
    const body = key === null ? slice : { total_count: items.length, [key]: slice };
    return json(200, body, headers);
  }
}

function repoJson(item: FakeRepo): Record<string, unknown> {
  return {
    ...sample("repository.json"),
    name: item.name,
    full_name: `${item.owner}/${item.name}`,
    owner: { login: item.owner, type: "User" },
    private: item.private,
  };
}

function installationJson(item: FakeInstallation): Record<string, unknown> {
  return {
    ...sample("installation.json"),
    id: item.id,
    account: { login: item.login, type: item.type },
    repository_selection: item.selection,
    html_url: item.htmlUrl ?? `https://github.com/settings/installations/${item.id}`,
  };
}
