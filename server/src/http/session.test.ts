import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, mock, test } from "node:test";
import { newSecret } from "./secrets.ts";
import { cookieValues, createSessions, MAX_SESSIONS } from "./session.ts";
import { errorCode, PORT, testApp } from "./test-app.ts";

const LAUNCH_PAGE = "Open the link patchit printed when it started.\n";

describe("the launch token", () => {
  test("swaps for an HttpOnly, SameSite=Strict session cookie and a 303 to /", async () => {
    const t = await testApp();
    const res = await t.call(`/?token=${t.token}`, { headers: { "sec-fetch-site": "none" } });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/");
    assert.equal(res.headers.get("cache-control"), "no-store");
    const cookie = res.headers.get("set-cookie") ?? "";
    assert.match(
      cookie,
      /^patchit_session_7824=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Strict; Path=\/$/,
    );
    assert.ok(!cookie.includes(t.token), "the session isn't the launch token");
  });

  test("works again while patchit runs, minting a new session each time", async () => {
    const t = await testApp();
    const first = await t.login();
    const second = await t.login();
    assert.notEqual(first, second);
    for (const cookie of [first, second]) {
      const res = await t.call("/api/app", { headers: { cookie } });
      assert.equal(res.status, 200);
    }
  });

  for (const site of [undefined, "none", "same-origin"]) {
    test(`is accepted with Sec-Fetch-Site ${site ?? "missing"}`, async () => {
      const t = await testApp();
      const headers: Record<string, string> = site === undefined ? {} : { "sec-fetch-site": site };
      const res = await t.call(`/?token=${t.token}`, { headers });
      assert.equal(res.status, 303);
    });
  }

  for (const site of ["cross-site", "same-site", "nested-navigate"]) {
    test(`is refused from Sec-Fetch-Site ${site}, even when right`, async () => {
      const t = await testApp();
      const res = await t.call(`/?token=${t.token}`, { headers: { "sec-fetch-site": site } });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("set-cookie"), null);
      assert.equal(await res.text(), LAUNCH_PAGE);
    });
  }

  test("refuses a wrong, short, repeated or padded token with a plain page", async () => {
    const t = await testApp();
    for (const query of [
      `token=${newSecret()}`,
      `token=${t.token.slice(0, 42)}`,
      `token=${t.token}A`,
      `token=${t.token}&token=${t.token}`,
      `token=${t.token}&next=/api`,
      "token=",
    ]) {
      const res = await t.call(`/?${query}`);
      assert.equal(res.status, 403, query);
      assert.equal(res.headers.get("content-type"), "text/plain; charset=utf-8");
      assert.equal(res.headers.get("set-cookie"), null);
      assert.equal(await res.text(), LAUNCH_PAGE);
    }
  });

  test("from another start of patchit opens nothing", async () => {
    const before = await testApp();
    const after = await testApp();
    const res = await after.call(`/?token=${before.token}`);
    assert.equal(res.status, 403);
    const cookie = await before.login();
    const api = await after.call("/api/app", { headers: { cookie } });
    assert.equal(await errorCode(api), "no_session");
  });

  test("is compared in constant time", async () => {
    const t = await testApp();
    const spy = mock.method(crypto, "timingSafeEqual");
    try {
      await t.call(`/?token=${newSecret()}`);
      assert.ok(spy.mock.callCount() >= 1);
    } finally {
      spy.mock.restore();
    }
  });
});

describe("the session cookie", () => {
  for (const [name, cookie] of [
    ["no cookie", null],
    ["a wrong session", `patchit_session_7824=${newSecret()}`],
    ["a malformed session", "patchit_session_7824=abc"],
    ["the launch token itself", "TOKEN"],
    ["another port's cookie name", "OTHER_PORT"],
    ["a cookie with a near name", "NEAR"],
  ] as const) {
    test(`/api refuses ${name}`, async () => {
      const t = await testApp();
      const valid = await t.login();
      const id = valid.split("=")[1] ?? "";
      const value =
        cookie === "TOKEN"
          ? `patchit_session_${PORT}=${t.token}`
          : cookie === "OTHER_PORT"
            ? `patchit_session_${PORT + 1}=${id}`
            : cookie === "NEAR"
              ? `xpatchit_session_${PORT}=${id}`
              : cookie;
      const headers: Record<string, string> = value === null ? {} : { cookie: value };
      for (const path of ["/api/app", "/api/test/cors", "/api/nothing-here"]) {
        const res = await t.call(path, { headers });
        assert.equal(res.status, 401, path);
        assert.equal(await errorCode(res), "no_session");
      }
    });
  }

  test("is checked on writes before anything else reads the body", async () => {
    const t = await testApp();
    const res = await t.call("/api/test/echo", {
      method: "POST",
      body: JSON.stringify({ text: "hi" }),
      headers: { "content-type": "application/json" },
    });
    assert.equal(await errorCode(res), "no_session");
  });

  test("still works beside cookies tossed in by another local page", async () => {
    const t = await testApp();
    const valid = await t.login();
    const tossed = `patchit_session_${PORT}=${newSecret()}`;
    const res = await t.call("/api/app", { headers: { cookie: `${tossed}; other=1; ${valid}` } });
    assert.equal(res.status, 200);
  });

  test("is compared in constant time", async () => {
    const t = await testApp();
    const cookie = await t.login();
    const spy = mock.method(crypto, "timingSafeEqual");
    try {
      await t.call("/api/app", { headers: { cookie } });
      assert.ok(spy.mock.callCount() >= 1);
    } finally {
      spy.mock.restore();
    }
  });
});

describe("the session store", () => {
  test("keeps the newest sessions only", () => {
    const token = newSecret();
    const sessions = createSessions(PORT, token);
    const ids = Array.from({ length: MAX_SESSIONS + 1 }, () => sessions.exchange(token) ?? "");
    const name = sessions.cookieName;
    assert.equal(sessions.isValid(`${name}=${ids[0]}`), false);
    assert.equal(sessions.isValid(`${name}=${ids[1]}`), true);
    assert.equal(sessions.isValid(`${name}=${ids.at(-1)}`), true);
  });

  test("refuses a launch token that isn't 32 bytes", () => {
    assert.throws(() => createSessions(PORT, "short"), TypeError);
  });

  test("reads only well-formed values of its own cookie", () => {
    const id = newSecret();
    const header = `a=1; patchit_session_7824=bad; patchit_session_7824 = ${id} ;b`;
    assert.deepEqual(cookieValues(header, "patchit_session_7824"), [id]);
    assert.deepEqual(cookieValues(undefined, "patchit_session_7824"), []);
  });
});
