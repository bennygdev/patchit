import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, describe, test } from "node:test";
import { appInfo } from "@patchit/core/api/app";
import { errorResponse } from "@patchit/core/api/errors";
import { createApp } from "./app.ts";
import { CONTENT_SECURITY_POLICY } from "./headers.ts";
import { listen, requestListener } from "./listen.ts";
import { newSecret } from "./secrets.ts";
import { fixture, testRoutes } from "./test-app.ts";
import { type RawResponse, rawRequest } from "./test-raw.ts";

let server: Server;
let port = 0;
let token = "";
const lines: string[] = [];

before(async () => {
  server = createServer();
  const listening = await listen(server, "127.0.0.1", 0);
  assert.ok(listening.ok);
  port = listening.port;
  token = newSecret();
  const app = createApp({
    port,
    launchToken: token,
    routes: testRoutes(),
    site: await fixture(),
    write: (line) => lines.push(line),
  });
  server.on("request", requestListener(app));
});

after(() => {
  server.closeAllConnections();
  server.close();
});

function code(res: RawResponse): string {
  return errorResponse.parse(JSON.parse(res.body)).error.code;
}

async function login(): Promise<string> {
  const res = await rawRequest(
    port,
    `GET /?token=${token} HTTP/1.1\nHost: 127.0.0.1:${port}\nConnection: close\n\n`,
  );
  assert.equal(res.status, 303);
  return (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

describe("a real listener on 127.0.0.1", () => {
  test("refuses rebinding and wrong-port Host headers", async () => {
    for (const host of ["evil.example", "127.0.0.1.nip.io", "127.0.0.1", "localhost"]) {
      for (const hostPort of [`${host}:${port}`, `${host}:${port + 1}`]) {
        if (hostPort === `127.0.0.1:${port}` || hostPort === `localhost:${port}`) continue;
        const res = await rawRequest(
          port,
          `GET / HTTP/1.1\nHost: ${hostPort}\nConnection: close\n\n`,
        );
        assert.equal(res.status, 403, hostPort);
        assert.equal(code(res), "forbidden_host");
        assert.equal(res.headers.get("content-security-policy"), CONTENT_SECURITY_POLICY);
      }
    }
  });

  test("refuses a request with no Host, in HTTP/1.1 and 1.0", async () => {
    const http11 = await rawRequest(port, "GET / HTTP/1.1\nConnection: close\n\n");
    assert.equal(http11.status, 400);
    const http10 = await rawRequest(port, "GET /api/app HTTP/1.0\n\n");
    assert.equal(http10.status, 400);
    assert.equal(code(http10), "invalid_request");
    assert.equal(http10.headers.get("x-content-type-options"), "nosniff");
  });

  test("refuses an absolute request line that names another host", async () => {
    const res = await rawRequest(
      port,
      `GET http://evil.example/api/app HTTP/1.1\nHost: 127.0.0.1:${port}\nConnection: close\n\n`,
    );
    assert.equal(code(res), "forbidden_host");
  });

  test("answers a preflight and TRACE with 405 and no CORS", async () => {
    for (const head of [
      `OPTIONS /api/app HTTP/1.1\nHost: 127.0.0.1:${port}\nOrigin: https://evil.example\nAccess-Control-Request-Method: POST\nConnection: close\n\n`,
      `TRACE / HTTP/1.1\nHost: 127.0.0.1:${port}\nConnection: close\n\n`,
    ]) {
      const res = await rawRequest(port, head);
      assert.equal(res.status, 405);
      assert.equal(code(res), "method_not_allowed");
      assert.deepEqual(
        [...res.headers.keys()].filter((h) => h.startsWith("access-control-")),
        [],
      );
    }
  });

  test("serves GET /api/app to a session, and nothing to a foreign page", async () => {
    const cookie = await login();
    const own = await rawRequest(
      port,
      `GET /api/app HTTP/1.1\nHost: 127.0.0.1:${port}\nCookie: ${cookie}\nSec-Fetch-Site: same-origin\nConnection: close\n\n`,
    );
    assert.equal(own.status, 200);
    appInfo.parse(JSON.parse(own.body));
    const foreign = await rawRequest(
      port,
      `POST /api/test/echo HTTP/1.1\nHost: 127.0.0.1:${port}\nOrigin: http://127.0.0.1:${port + 1}\nCookie: ${cookie}\nContent-Type: text/plain\nContent-Length: 2\nConnection: close\n\n{}`,
    );
    assert.equal(code(foreign), "forbidden_origin");
  });

  // Kept alive, so the server drains what's in flight before closing and never resets the answer
  test("stops reading a chunked body past 1 MiB", async () => {
    const cookie = await login();
    const piece = new Uint8Array(64 * 1024).fill(0x20);
    const frame = (bytes: Uint8Array) =>
      Buffer.concat([Buffer.from(`${bytes.length.toString(16)}\r\n`), bytes, Buffer.from("\r\n")]);
    const chunks = Array.from({ length: 18 }, () => frame(piece));
    const res = await rawRequest(
      port,
      `POST /api/test/echo HTTP/1.1\nHost: 127.0.0.1:${port}\nOrigin: http://127.0.0.1:${port}\nCookie: ${cookie}\nContent-Type: application/json\nTransfer-Encoding: chunked\n\n`,
      [...chunks, Buffer.from("0\r\n\r\n")],
    );
    assert.equal(res.status, 413);
    assert.equal(code(res), "payload_too_large");
  });

  test("never logs the token or a session", async () => {
    const cookie = await login();
    const id = cookie.split("=")[1] ?? "";
    const log = lines.join("\n");
    assert.ok(log.length > 0);
    assert.ok(!log.includes(token) && !log.includes(id));
  });

  test("reports a port that's in use", async () => {
    const second = createServer();
    try {
      assert.deepEqual(await listen(second, "127.0.0.1", port), { ok: false, reason: "in_use" });
    } finally {
      second.close();
    }
  });
});
