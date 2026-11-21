import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { errorResponse } from "@patchit/core/api/errors";
import { MESSAGES } from "./errors.ts";
import { createLog } from "./log.ts";
import { noParams, noQuery, readRoute } from "./routes.ts";
import { testApp, testRoutes } from "./test-app.ts";

describe("errors and the log", () => {
  test("an internal error answers a generic message and logs a scrubbed one", async () => {
    let cookie = "";
    const boom = readRoute({
      method: "GET",
      path: "/api/test/boom",
      params: noParams,
      query: noQuery,
      handle: ({ c }) => {
        throw new Error(`failed with ${c.req.header("cookie")} and ghp_${"a".repeat(36)}`);
      },
    });
    const t = await testApp({ routes: [...testRoutes(), boom] });
    cookie = await t.login();
    const sessionId = cookie.split("=")[1] ?? "";
    const res = await t.call("/api/test/boom", { headers: { cookie } });
    assert.equal(res.status, 500);
    const text = await res.text();
    const body = errorResponse.parse(JSON.parse(text));
    assert.deepEqual(body.error, {
      code: "internal_error",
      message: MESSAGES.internal,
      details: [],
    });

    const log = t.lines.join("\n");
    assert.match(
      log,
      /error: GET \/api\/test\/boom: Error: failed with patchit_session_7824=\[redacted\]/,
    );
    for (const secret of [sessionId, t.token, `ghp_${"a".repeat(36)}`]) {
      assert.ok(!log.includes(secret), "no session, token or key in the log");
      assert.ok(!text.includes(secret), "none in the answer either");
    }
  });

  test("request lines keep the method, path, status and time, never the query", async () => {
    const t = await testApp();
    await t.login();
    await t.call(`/?token=${t.token}&x=1`);
    assert.match(t.lines[0] ?? "", /^GET \/ 303 \d+ms$/);
    assert.match(t.lines[1] ?? "", /^GET \/ 403 \d+ms$/);
    assert.ok(!t.lines.join("\n").includes(t.token));
  });

  test("lines lose control characters and the secrets they're told about", () => {
    const lines: string[] = [];
    const log = createLog(
      (line) => lines.push(line),
      () => ["s3cr3t-value"],
    );
    log.note(`file ${String.fromCodePoint(0x1b)}[31mred${String.fromCodePoint(0x07)} s3cr3t-value`);
    log.request("GET", `/x${String.fromCodePoint(0x1b)}]0;title`, 200, 1.4);
    log.note(`split s3cr3t${String.fromCodePoint(0x7f)}-value`);
    assert.deepEqual(lines, ["file red [redacted]", "GET /x 200 1ms", "split [redacted]"]);
  });
});
