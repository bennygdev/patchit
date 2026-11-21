import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { loadSite, NOT_BUILT } from "./site.ts";
import { errorCode, FIXTURE_WEB, JSON_HEADERS, testApp } from "./test-app.ts";

const PAGE = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };

describe("web/dist", () => {
  test("serves index.html at / with no-cache", async () => {
    const t = await testApp();
    const res = await t.call("/", { headers: PAGE });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "no-cache");
    assert.match(await res.text(), /patchit fixture/);
  });

  test("serves hashed assets as immutable, with their real types", async () => {
    const t = await testApp();
    const js = await t.call("/assets/app-3f9a1c7d.js");
    assert.equal(js.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(js.headers.get("cache-control"), "public, max-age=31536000, immutable");
    const icon = await t.call("/favicon.svg");
    assert.equal(icon.headers.get("content-type"), "image/svg+xml");
    assert.equal(icon.headers.get("cache-control"), "no-cache");
  });

  test("falls back to index.html for a page the SPA owns", async () => {
    const t = await testApp();
    const res = await t.call("/settings/ai", { headers: PAGE });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /patchit fixture/);
    const head = await t.call("/settings", { method: "HEAD", headers: PAGE });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
  });

  test("answers a missing asset with JSON 404, not the SPA", async () => {
    const t = await testApp();
    for (const p of ["/assets/missing.js", "/assets/", "/../../package.json", "/%2e%2e/x"]) {
      const res = await t.call(p);
      assert.equal(res.status, 404, p);
      assert.equal(await errorCode(res), "not_found");
    }
  });

  test("never answers /api with the SPA, however it's written", async () => {
    const t = await testApp();
    const cookie = await t.login();
    for (const p of ["/api", "/api/", "/api/nothing", "/API/app", "//api/app", "/api/%61pp/x"]) {
      const without = await t.call(p, { headers: PAGE });
      assert.equal(await errorCode(without), "no_session", p);
      const withSession = await t.call(p, { headers: { ...PAGE, cookie } });
      assert.equal(withSession.headers.get("content-type"), "application/json; charset=utf-8");
      assert.equal(await errorCode(withSession), "not_found", p);
    }
  });

  test("takes only GET and HEAD outside /api", async () => {
    const t = await testApp();
    const res = await t.call("/", { method: "POST", body: "{}", headers: JSON_HEADERS });
    assert.equal(await errorCode(res), "method_not_allowed");
  });

  test("says how to build the web app when it isn't built", async () => {
    const t = await testApp({ site: null });
    const res = await t.call("/", { headers: PAGE });
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, NOT_BUILT);
  });
});

describe("loadSite", () => {
  test("maps every file to its URL path", async () => {
    const loaded = await loadSite(FIXTURE_WEB);
    assert.ok(loaded.ok);
    assert.deepEqual([...loaded.site.keys()].sort(), [
      "/assets/app-3f9a1c7d.js",
      "/favicon.svg",
      "/index.html",
    ]);
  });

  test("reports a folder that's missing or has no index.html", async () => {
    const empty = await mkdtemp(path.join(tmpdir(), "patchit-site-test-"));
    try {
      assert.deepEqual(await loadSite(path.join(empty, "dist")), {
        ok: false,
        reason: "not built",
      });
      assert.deepEqual(await loadSite(empty), { ok: false, reason: "not built" });
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });
});
