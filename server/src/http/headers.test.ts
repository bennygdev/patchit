import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CONTENT_SECURITY_POLICY } from "./headers.ts";
import { JSON_HEADERS, testApp } from "./test-app.ts";

// DESIGN.md §13.6, written out in full so a change to the policy has to change this test too
const EXPECTED_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
  "font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'; object-src 'none'";

const EXPECTED = {
  "content-security-policy": EXPECTED_CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

function assertSecure(res: Response, what: string): void {
  for (const [name, value] of Object.entries(EXPECTED)) {
    assert.equal(res.headers.get(name), value, `${name} on ${what}`);
  }
  const cors = [...res.headers.keys()].filter((name) => name.startsWith("access-control-"));
  assert.deepEqual(cors, [], `no CORS headers on ${what}`);
}

describe("security headers", () => {
  test("the policy is the one DESIGN gives", () => {
    assert.equal(CONTENT_SECURITY_POLICY, EXPECTED_CSP);
  });

  test("are on the SPA, its assets, the launch answers and every error", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const cases: [string, Promise<Response>][] = [
      ["the SPA", t.call("/", { headers: { accept: "text/html" } })],
      ["an asset", t.call("/assets/app-3f9a1c7d.js")],
      ["the SPA fallback", t.call("/repos", { headers: { accept: "text/html" } })],
      ["the launch redirect", t.call(`/?token=${t.token}`)],
      ["the launch refusal", t.call("/?token=nope")],
      ["a 403 Host", t.call("/", { headers: { host: "evil.example:7824" } })],
      ["a 403 Origin", t.call("/api/app", { headers: { origin: "null", cookie } })],
      ["a 405 OPTIONS", t.call("/api/app", { method: "OPTIONS", headers: { cookie } })],
      ["a 401", t.call("/api/app")],
      ["a 404", t.call("/api/nothing", { headers: { cookie } })],
      ["a 415", t.call("/api/test/echo", { method: "POST", body: "a=1", headers: { cookie } })],
      [
        "a 413",
        t.call("/api/test/echo", {
          method: "POST",
          body: "{}",
          headers: { ...JSON_HEADERS, "content-length": String(2 ** 21), cookie },
        }),
      ],
    ];
    for (const [what, pending] of cases) assertSecure(await pending, what);
  });

  test("API answers are never stored, and a route can't add CORS", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const app = await t.call("/api/app", { headers: { cookie } });
    assert.equal(app.headers.get("cache-control"), "no-store");
    assertSecure(app, "GET /api/app");
    const cors = await t.call("/api/test/cors", { headers: { cookie } });
    assert.equal(cors.status, 200);
    assertSecure(cors, "a route that sets Access-Control-Allow-Origin");
  });
});
