import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { errorCode, JSON_HEADERS, ORIGIN, PORT, testApp } from "./test-app.ts";

const WRITES = ["POST", "PUT", "PATCH"] as const;
const BODY = JSON.stringify({ text: "hi" });

describe("the Host allowlist", () => {
  for (const host of [
    "evil.example:7824",
    "127.0.0.1.nip.io:7824",
    "127.0.0.1:7825",
    "localhost:7825",
    "127.0.0.1",
    "localhost",
    "LOCALHOST:7824",
    "[::1]:7824",
    "0.0.0.0:7824",
  ]) {
    test(`refuses Host ${host}, even for the SPA`, async () => {
      const t = await testApp();
      for (const path of ["/", "/api/app", `/?token=${t.token}`]) {
        const res = await t.call(path, { headers: { host } });
        assert.equal(res.status, 403);
        assert.equal(await errorCode(res), "forbidden_host");
      }
    });
  }

  test("refuses a request with no Host header", async () => {
    const t = await testApp();
    const res = await t.app.hono.request(`${ORIGIN}/`);
    assert.equal(await errorCode(res), "forbidden_host");
  });

  test("refuses a request line naming another host than Host", async () => {
    const t = await testApp();
    const res = await t.app.hono.request("http://evil.example:7824/", {
      headers: { host: `127.0.0.1:${PORT}` },
    });
    assert.equal(await errorCode(res), "forbidden_host");
  });

  test("lets both loopback names in", async () => {
    const t = await testApp();
    for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`]) {
      const res = await t.app.hono.request(`http://${host}/`, { headers: { host } });
      assert.equal(res.status, 200);
    }
  });
});

describe("methods", () => {
  test("answers an OPTIONS preflight with 405 and no CORS headers", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/test/echo", {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
        cookie,
      },
    });
    assert.equal(res.status, 405);
    assert.equal(await errorCode(res), "method_not_allowed");
    assert.deepEqual(
      [...res.headers.keys()].filter((name) => name.startsWith("access-control-")),
      [],
    );
  });

  test("refuses methods patchit doesn't use", async () => {
    const t = await testApp();
    for (const method of ["PROPFIND", "MKCOL", "REPORT"]) {
      const res = await t.call("/", { method });
      assert.equal(await errorCode(res), "method_not_allowed");
    }
  });
});

describe("Origin and Fetch Metadata", () => {
  for (const method of [...WRITES, "DELETE"]) {
    for (const origin of [
      "https://evil.example",
      "null",
      "http://127.0.0.1:7825",
      "http://localhost:7825",
      "https://127.0.0.1:7824",
      "http://127.0.0.1:7824/",
      "http://127.0.0.1.nip.io:7824",
    ]) {
      test(`refuses ${method} with Origin ${origin}`, async () => {
        const t = await testApp();
        const cookie = await t.login();
        const body = method === "DELETE" ? null : BODY;
        const res = await t.call("/api/test/echo", {
          method,
          body,
          headers: { ...JSON_HEADERS, origin, cookie },
        });
        assert.equal(res.status, 403);
        assert.equal(await errorCode(res), "forbidden_origin");
      });
    }
  }

  test("refuses writes without an Origin", async () => {
    const t = await testApp();
    const cookie = await t.login();
    for (const method of [...WRITES, "DELETE"]) {
      const init = { method, body: method === "DELETE" ? null : BODY };
      const request = new Request(`${ORIGIN}/api/test/echo`, init);
      request.headers.set("host", `127.0.0.1:${PORT}`);
      request.headers.set("cookie", cookie);
      request.headers.set("content-type", "application/json");
      const res = await t.app.hono.request(request);
      assert.equal(await errorCode(res), "forbidden_origin", method);
    }
  });

  test("refuses an Origin that names the other loopback host", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/test/echo", {
      method: "POST",
      body: BODY,
      headers: { ...JSON_HEADERS, origin: `http://localhost:${PORT}`, cookie },
    });
    assert.equal(await errorCode(res), "forbidden_origin");
  });

  test("refuses a GET that carries a foreign Origin", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/app", { headers: { origin: "https://evil.example", cookie } });
    assert.equal(await errorCode(res), "forbidden_origin");
  });

  for (const site of ["cross-site", "same-site", "none"]) {
    test(`refuses /api with Sec-Fetch-Site ${site}`, async () => {
      const t = await testApp();
      const cookie = await t.login();
      for (const init of [
        { headers: { "sec-fetch-site": site, cookie } },
        {
          method: "POST",
          body: BODY,
          headers: { ...JSON_HEADERS, "sec-fetch-site": site, cookie },
        },
      ]) {
        const res = await t.call(init.method ? "/api/test/echo" : "/api/test/cors", init);
        assert.equal(await errorCode(res), "forbidden_origin");
      }
    });
  }

  test("lets our own tab's requests through", async () => {
    const t = await testApp();
    const cookie = await t.login();
    for (const method of WRITES) {
      const res = await t.call("/api/test/echo", {
        method,
        body: BODY,
        headers: { ...JSON_HEADERS, "sec-fetch-site": "same-origin", cookie },
      });
      assert.equal(res.status, 200, method);
      assert.deepEqual(await res.json(), { text: "hi" });
    }
    const del = await t.call("/api/test/echo", { method: "DELETE", headers: { cookie } });
    assert.equal(del.status, 204);
  });

  test("serves the SPA to a link from another site", async () => {
    const t = await testApp();
    const res = await t.call("/", { headers: { "sec-fetch-site": "cross-site" } });
    assert.equal(res.status, 200);
  });
});

describe("JSON-only writes", () => {
  for (const type of [
    "application/x-www-form-urlencoded",
    "multipart/form-data; boundary=x",
    "text/plain",
    "text/plain; charset=utf-8",
    "application/json; charset=latin1",
    "application/jsonp",
    "application/json, text/plain",
    "",
  ]) {
    test(`refuses writes sent as "${type}"`, async () => {
      const t = await testApp();
      const cookie = await t.login();
      for (const method of WRITES) {
        const res = await t.call("/api/test/echo", {
          method,
          body: BODY,
          headers: { "content-type": type, cookie },
        });
        assert.equal(res.status, 415, method);
        assert.equal(await errorCode(res), "unsupported_media_type");
      }
    });
  }

  test("refuses a write with no Content-Type at all", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/test/echo", {
      method: "POST",
      body: new TextEncoder().encode(BODY),
      headers: { cookie },
    });
    assert.equal(await errorCode(res), "unsupported_media_type");
  });

  test("refuses a compressed body", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/test/echo", {
      method: "POST",
      body: BODY,
      headers: { ...JSON_HEADERS, "content-encoding": "gzip", cookie },
    });
    assert.equal(await errorCode(res), "unsupported_media_type");
  });

  test("takes JSON with a UTF-8 charset", async () => {
    const t = await testApp();
    const cookie = await t.login();
    for (const type of ["application/json; charset=utf-8", "Application/JSON;charset=UTF-8"]) {
      const res = await t.call("/api/test/echo", {
        method: "POST",
        body: BODY,
        headers: { "content-type": type, cookie },
      });
      assert.equal(res.status, 200, type);
    }
  });

  test("refuses a DELETE with a body", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const res = await t.call("/api/test/echo", {
      method: "DELETE",
      body: BODY,
      headers: { ...JSON_HEADERS, "content-length": String(BODY.length), cookie },
    });
    assert.equal(await errorCode(res), "invalid_request");
  });
});
