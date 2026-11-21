import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { errorResponse } from "@patchit/core/api/errors";
import { Hono } from "hono";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import { BODY_LIMITS } from "./body.ts";
import { mountRoutes, noParams, noQuery, readRoute } from "./routes.ts";
import { errorCode, JSON_HEADERS, testApp } from "./test-app.ts";

const MIB = 1024 * 1024;

function streamOf(bytes: number, chunk = 64 * 1024): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes) return controller.close();
      const size = Math.min(chunk, bytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size).fill(0x20));
    },
  });
}

async function post(
  path: string,
  body: string | Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array>,
  extra: Record<string, string> = {},
) {
  const t = await testApp();
  const cookie = await t.login();
  const init = { method: "POST", body, headers: { ...JSON_HEADERS, cookie, ...extra } };
  return t.call(path, init.body instanceof ReadableStream ? { ...init, duplex: "half" } : init);
}

describe("request bodies", () => {
  test("refuses a declared length over 1 MiB before reading it", async () => {
    const res = await post("/api/test/echo", "{}", { "content-length": String(MIB + 1) });
    assert.equal(res.status, 413);
    assert.equal(await errorCode(res), "payload_too_large");
  });

  test("stops reading a streamed body at 1 MiB", async () => {
    const res = await post("/api/test/echo", streamOf(BODY_LIMITS.default + 1));
    assert.equal(await errorCode(res), "payload_too_large");
  });

  test("gives upload batches 32 MiB, and no more", async () => {
    const data = "x".repeat(2 * MIB);
    const ok = await post("/api/test/upload", JSON.stringify({ data }));
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { size: data.length });
    const over = await post("/api/test/upload", streamOf(BODY_LIMITS.upload + 1, MIB));
    assert.equal(await errorCode(over), "payload_too_large");
  });

  for (const [what, body] of [
    ["an empty body", ""],
    ["text that isn't JSON", "{text: hi}"],
    ["bytes that aren't UTF-8", new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x7d])],
  ] as const) {
    test(`refuses ${what}`, async () => {
      const res = await post("/api/test/echo", body);
      assert.equal(await errorCode(res), "invalid_request");
    });
  }

  test("lists each field's problem without echoing what was sent", async () => {
    const secret = fakeSecret("sk-ant", "-api03-planted-value-0123456789");
    const res = await post("/api/test/echo", JSON.stringify({ text: secret, [secret]: 1 }));
    const text = await res.text();
    assert.ok(!text.includes(secret), "the sent value and key never come back");
    const body = errorResponse.parse(JSON.parse(text));
    assert.equal(body.error.code, "invalid_request");
    assert.deepEqual(body.error.details, [
      { path: "text", problem: "is too long or too large" },
      { path: "body", problem: "has fields that aren't allowed" },
    ]);
  });
});

describe("path parameters and queries", () => {
  test("are checked with the route's schemas", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const id = randomUUID();
    const ok = await t.call(`/api/test/items/${id}?scan=latest`, { headers: { cookie } });
    assert.deepEqual(await ok.json(), { id, scan: "latest" });
    for (const path of [
      "/api/test/items/not-a-uuid",
      `/api/test/items/${id}?scan=everything`,
      `/api/test/items/${id}?extra=1`,
      `/api/test/items/${id}?scan=latest&scan=first`,
      "/api/app?debug=1",
    ]) {
      const res = await t.call(path, { headers: { cookie } });
      assert.equal(await errorCode(res), "invalid_request", path);
    }
  });
});

describe("the route registry", () => {
  test("answers 405 for a known path with another method, 404 for an unknown one", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const wrong = await t.call("/api/app", { method: "DELETE", headers: { cookie } });
    assert.equal(await errorCode(wrong), "method_not_allowed");
    const missing = await t.call("/api/nothing", { headers: { cookie } });
    assert.equal(await errorCode(missing), "not_found");
    const head = await t.call("/api/app", { method: "HEAD", headers: { cookie } });
    assert.equal(head.status, 200);
  });

  test("refuses a route outside /api or given twice", () => {
    const route = readRoute({
      method: "GET",
      path: "/api/x",
      params: noParams,
      query: noQuery,
      handle: ({ c }) => c.body(null, 204),
    });
    assert.throws(() => mountRoutes(new Hono(), [route, route]), TypeError);
    const outside = { ...route, path: "/x" } as unknown as typeof route;
    assert.throws(() => mountRoutes(new Hono(), [outside]), TypeError);
  });
});
