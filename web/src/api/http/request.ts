import { errorResponse } from "@patchit/core/api/errors";
import type { ApiFailure, ApiResult, Done } from "../client.ts";
import { clientFailure, failed } from "../failure.ts";

// The narrowest view of a zod schema the client needs, so web needs no zod import of its own
export type Issue = { readonly path: readonly PropertyKey[]; readonly message: string };
export type Schema<T> = {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { readonly issues: readonly Issue[] } };
};

export type BugReport = { route: string; status: number; issues: string[] };

export type Transport = {
  readonly fetch: typeof fetch;
  readonly report: (failure: ApiFailure | null) => void;
  readonly reportBug: (bug: BugReport) => void;
};

export type Path = { readonly path: string; readonly hasParams: boolean };
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type Query = Readonly<Record<string, string>>;

// Path segments are encoded one by one, so an ID can never add a segment or a query
export function api(strings: TemplateStringsArray, ...params: string[]): Path {
  let path = strings[0] ?? "";
  params.forEach((param, i) => {
    path += encodeURIComponent(param) + (strings[i + 1] ?? "");
  });
  if (!path.startsWith("/api/")) throw new TypeError(`${path} isn't an API path`);
  return { path, hasParams: params.length > 0 };
}

export function withQuery(path: Path, query: Query): Path {
  return { ...path, path: `${path.path}?${new URLSearchParams(query).toString()}` };
}

const GATEWAY = new Set([502, 503, 504]);

function issueText(issues: readonly Issue[]): string[] {
  // Paths and problems only: the values themselves stay out of the console
  return issues
    .slice(0, 20)
    .map((i) => `${i.path.map(String).join(".") || "(body)"}: ${i.message}`);
}

async function readJson(response: Response): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    const text = await response.text();
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

export type Requester = {
  send(method: Method, path: Path, body?: unknown): Promise<ApiResult<Response>>;
  json<T>(method: Method, path: Path, schema: Schema<T>, body?: unknown): Promise<ApiResult<T>>;
  done(method: Method, path: Path, body?: unknown): Promise<Done>;
};

export function createRequester(transport: Transport): Requester {
  const route = (method: Method, path: Path) => `${method} ${path.path.split("?")[0]}`;

  const failure = (f: ApiFailure): ApiResult<never> => {
    transport.report(f);
    return failed(f);
  };

  const bug = (method: Method, path: Path, status: number, issues: string[]) => {
    transport.reportBug({ route: route(method, path), status, issues });
    return failure(clientFailure("bad_response", status));
  };

  async function errorOf(method: Method, path: Path, response: Response) {
    const read = await readJson(response);
    const parsed = read.ok ? errorResponse.safeParse(read.value) : null;
    if (parsed?.success) {
      const { error } = parsed.data;
      // A route with no IDs in its path that's missing was never built into this server
      if (error.code === "not_found" && !path.hasParams) {
        return failure(clientFailure("not_built", response.status));
      }
      return failure({ status: response.status, error });
    }
    // A gateway or the dev proxy answering for a server that's gone
    if (GATEWAY.has(response.status) && !parsed) {
      return failure(clientFailure("unreachable", response.status));
    }
    return bug(
      method,
      path,
      response.status,
      parsed ? issueText(parsed.error.issues) : ["not JSON"],
    );
  }

  async function send(method: Method, path: Path, body?: unknown): Promise<ApiResult<Response>> {
    const write = method === "POST" || method === "PUT" || method === "PATCH";
    const headers: Record<string, string> = { accept: "application/json" };
    // DESIGN.md §13.4: writes are JSON, {} when there's nothing to say; DELETE sends no body
    if (write) headers["content-type"] = "application/json";
    let response: Response;
    try {
      response = await transport.fetch(path.path, {
        method,
        headers,
        body: write ? JSON.stringify(body ?? {}) : undefined,
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      return failure(clientFailure("unreachable"));
    }
    if (!response.ok) return errorOf(method, path, response);
    transport.report(null);
    return { ok: true, data: response };
  }

  return {
    send,
    async json(method, path, schema, body) {
      const sent = await send(method, path, body);
      if (!sent.ok) return sent;
      const read = await readJson(sent.data);
      if (!read.ok) return bug(method, path, sent.data.status, ["not JSON"]);
      const parsed = schema.safeParse(read.value);
      if (!parsed.success)
        return bug(method, path, sent.data.status, issueText(parsed.error.issues));
      return { ok: true, data: parsed.data };
    },
    async done(method, path, body) {
      const sent = await send(method, path, body);
      if (!sent.ok) return sent;
      await sent.data.body?.cancel();
      return { ok: true, data: null };
    },
  };
}
