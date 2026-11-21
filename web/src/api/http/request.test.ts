import assert from "node:assert/strict";
import { test } from "node:test";
import { errorCodesByStatus } from "@patchit/core/api/errors";
import type { ApiFailure, ApiResult } from "../client.ts";
import { type ConnectionState, createConnection } from "../connection.ts";
import { createHttpClient } from "./client.ts";
import type { EventSourceLike } from "./events.ts";
import type { BugReport } from "./request.ts";

type Call = { url: string; init: RequestInit };

const repoId = "8a1f3c2e-4b5d-4e6f-8a7b-9c0d1e2f3a4b";
const appInfo = {
  version: "0.1.0",
  mode: "npx",
  platform: "linux",
  localRoots: null,
  features: { githubApp: true, keychain: true, history: true },
};

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function setup(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const bugs: BugReport[] = [];
  const reports: (ApiFailure | null)[] = [];
  const client = createHttpClient({
    fetch: async (input, init = {}) => {
      const call = { url: String(input), init };
      calls.push(call);
      return answer(call);
    },
    report: (failure) => reports.push(failure),
    reportBug: (bug) => bugs.push(bug),
    openEvents: (): EventSourceLike => assert.fail("no events in these tests"),
  });
  return { client, calls, bugs, reports };
}

function failureOf<T>(result: ApiResult<T>): ApiFailure {
  if (result.ok) assert.fail("expected a failure");
  return result.failure;
}

test("a success is parsed with its schema, from a relative same-origin URL", async () => {
  const { client, calls, reports } = setup(() => json(200, appInfo));
  const result = await client.getApp();
  assert.deepEqual(result, { ok: true, data: appInfo });
  const [call] = calls;
  assert.equal(call?.url, "/api/app");
  assert.equal(call?.init.method, "GET");
  assert.equal(call?.init.credentials, "same-origin");
  assert.equal(call?.init.body, undefined);
  assert.deepEqual(reports, [null]);
});

test("writes send JSON, {} when there's nothing to say; DELETE sends no body", async () => {
  const { client, calls } = setup(() => new Response(null, { status: 202 }));
  assert.deepEqual(await client.refreshThreatData(), { ok: true, data: null });
  assert.deepEqual(await client.forgetRepo(repoId), { ok: true, data: null });
  const [post, del] = calls;
  assert.equal(post?.init.body, "{}");
  assert.deepEqual(post?.init.headers, {
    accept: "application/json",
    "content-type": "application/json",
  });
  assert.equal(del?.url, `/api/repos/${repoId}`);
  assert.equal(del?.init.body, undefined);
  assert.equal(new Headers(del?.init.headers).has("content-type"), false);
});

test("path parameters are encoded, so an ID can't add segments or a query", async () => {
  const { client, calls } = setup(() => json(404, notFound));
  await client.getRepo("../app?x=1");
  assert.equal(calls[0]?.url, "/api/repos/..%2Fapp%3Fx%3D1");
});

const notFound = { error: { code: "not_found", message: "Nothing here.", details: [] } };

test("every server error code keeps its status, code, message and details", async () => {
  for (const [status, codes] of Object.entries(errorCodesByStatus)) {
    for (const code of codes) {
      const details = code === "already_exists" ? [{ repoId }] : [];
      const body = { error: { code, message: `Plain words for ${code}.`, details } };
      const { client, reports } = setup(() => json(Number(status), body));
      const failure = failureOf(await client.getRepo(repoId));
      assert.deepEqual(failure, { status: Number(status), error: body.error }, code);
      assert.deepEqual(reports, [failure]);
    }
  }
});

test("a missing route with no IDs in its path is reported as not built yet", async () => {
  const { client } = setup(() => json(404, notFound));
  assert.equal(failureOf(await client.listRepos()).error.code, "not_built");
  assert.equal(failureOf(await client.getRepo(repoId)).error.code, "not_found");
});

test("a 401 no_session reaches the connection, and stays until the link is reopened", async () => {
  const connection = createConnection();
  const states: ConnectionState[] = [];
  connection.subscribe(() => states.push(connection.get()));
  const body = { error: { code: "no_session", message: "Open the link.", details: [] } };
  const client = createHttpClient({
    fetch: async (input) => (String(input) === "/api/app" ? json(200, appInfo) : json(401, body)),
    report: connection.report,
    openEvents: (): EventSourceLike => assert.fail("no events"),
  });
  await client.listRepos();
  await client.getApp();
  assert.equal(connection.get(), "no_session");
  assert.deepEqual(states, ["no_session"]);
});

test("a schema mismatch is a bad answer and is reported as a bug, without values", async () => {
  const { client, bugs } = setup(() => json(200, { ...appInfo, mode: "s3cret-mode" }));
  const failure = failureOf(await client.getApp());
  assert.equal(failure.error.code, "bad_response");
  assert.equal(bugs.length, 1);
  assert.equal(bugs[0]?.route, "GET /api/app");
  assert.ok(bugs[0]?.issues[0]?.startsWith("mode:"));
  assert.ok(!JSON.stringify(bugs).includes("s3cret-mode"));
});

test("an error body that isn't the API's shape is a bug too", async () => {
  const { client, bugs } = setup(() => json(400, { message: "nope" }));
  assert.equal(failureOf(await client.listRepos()).error.code, "bad_response");
  assert.equal(bugs.length, 1);
});

test("no answer, or a gateway's page, means the server is unreachable", async () => {
  const down = setup(() => Promise.reject(new TypeError("fetch failed")));
  const failure = failureOf(await down.client.getApp());
  assert.deepEqual(failure.status, 0);
  assert.equal(failure.error.code, "unreachable");
  assert.equal(down.reports[0]?.error.code, "unreachable");

  const proxy = setup(() => new Response("Bad gateway", { status: 502 }));
  assert.equal(failureOf(await proxy.client.getApp()).error.code, "unreachable");
  assert.equal(proxy.bugs.length, 0);
});

test("an export comes back as a file named by the server", async () => {
  const { client, calls } = setup(
    () =>
      new Response("{}", {
        headers: { "content-disposition": 'attachment; filename="patchit-site-2026-11-21.json"' },
      }),
  );
  const result = await client.exportFile(repoId, { format: "json", scan: "latest" });
  assert.equal(result.ok && result.data.name, "patchit-site-2026-11-21.json");
  assert.equal(calls[0]?.url, `/api/repos/${repoId}/export?format=json&scan=latest`);
});

test("an export name that isn't a plain file name is replaced", async () => {
  const { client } = setup(
    () =>
      new Response("{}", {
        headers: { "content-disposition": 'attachment; filename="../../evil.sh"' },
      }),
  );
  const result = await client.exportFile(repoId, { format: "sarif", scan: "latest" });
  assert.equal(result.ok && result.data.name, "patchit-export.sarif");
});
