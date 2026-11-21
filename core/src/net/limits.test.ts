import assert from "node:assert/strict";
import { test } from "node:test";
import { createNet } from "./client.ts";
import { NetError } from "./errors.ts";
import { GITHUB_OAUTH_MAX_BYTES, type NetPurpose, PURPOSES } from "./purposes.ts";
import { bytes, fakeBody, fakeFetch, fakeTimer, type Route, settlesSoon } from "./test-fakes.ts";

const DEVICE_CODE = "https://github.com/login/device/code";
const POST = { method: "POST", body: "client_id=x" };

function setup(route: Route) {
  const fake = fakeFetch(route);
  const timer = fakeTimer();
  const net = createNet({ version: "0.1.0", fetch: fake.fetch, startTimer: timer.startTimer });
  return { fake, timer, fetchFor: (purpose: NetPurpose) => net.forPurpose(purpose) };
}

function isNetError(code: string) {
  return (error: unknown) => error instanceof NetError && error.code === code;
}

const never = () => new Promise<Response>(() => undefined);

test("a request that never answers times out with the purpose's own limit", async () => {
  const { fake, timer, fetchFor } = setup(never);
  const pending = fetchFor("github-api")("https://api.github.com/user");
  assert.deepEqual(timer.delays(), [PURPOSES["github-api"].timeoutMs]);
  timer.fire();
  await assert.rejects(settlesSoon(pending), isNetError("timeout"));
  assert.equal(fake.calls[0]?.signal.aborted, true, "the underlying request is aborted too");
});

test("a body that stalls times out, and the connection is dropped", async () => {
  const body = fakeBody([bytes(10)], false);
  const { timer, fetchFor } = setup(() => new Response(body.stream));
  const response = await fetchFor("threat-kev")("https://www.cisa.gov/kev.json");
  assert.deepEqual(timer.delays(), [PURPOSES["threat-kev"].timeoutMs]);
  const reader = response.body?.getReader();
  assert.ok(reader);
  assert.equal((await reader.read()).value?.byteLength, 10);
  const next = reader.read();
  timer.fire();
  await assert.rejects(settlesSoon(next), isNetError("timeout"));
  assert.equal(body.cancelled(), true);
});

test("the timer stops once the body is read, refused or empty", async () => {
  const done = setup(() => new Response("ok"));
  await (await done.fetchFor("github-api")("https://api.github.com/user")).text();
  assert.equal(done.timer.active(), 0);
  const empty = setup(() => new Response(null, { status: 204 }));
  await empty.fetchFor("github-api")("https://api.github.com/user");
  assert.equal(empty.timer.active(), 0);
  const refused = setup(
    () => new Response("x", { status: 302, headers: { location: "//e.example" } }),
  );
  await assert.rejects(refused.fetchFor("github-api")("https://api.github.com/user"));
  assert.equal(refused.timer.active(), 0);
});

test("a body past the cap errors mid-stream; it's never cut short silently", async () => {
  const chunk = GITHUB_OAUTH_MAX_BYTES / 4;
  const body = fakeBody([bytes(chunk), bytes(chunk), bytes(chunk), bytes(chunk), bytes(1)], false);
  const { timer, fetchFor } = setup(() => new Response(body.stream));
  const response = await fetchFor("github-oauth")(DEVICE_CODE, POST);
  const reader = response.body?.getReader();
  let received = 0;
  const readAll = async () => {
    for (;;) {
      const next = await reader?.read();
      if (next === undefined || next.done) return;
      received += next.value.byteLength;
    }
  };
  await assert.rejects(settlesSoon(readAll()), isNetError("too_large"));
  assert.equal(received, GITHUB_OAUTH_MAX_BYTES, "nothing past the cap reaches the caller");
  assert.equal(body.cancelled(), true);
  assert.equal(timer.active(), 0);
});

test("text() and json() reject at the cap, and a body of exactly the cap passes", async () => {
  const over = () => new Response(fakeBody([bytes(GITHUB_OAUTH_MAX_BYTES + 1)], true).stream);
  const { fetchFor } = setup(over);
  await assert.rejects(
    (await fetchFor("github-oauth")(DEVICE_CODE, POST)).text(),
    isNetError("too_large"),
  );
  await assert.rejects(
    (await fetchFor("github-oauth")(DEVICE_CODE, POST)).json(),
    isNetError("too_large"),
  );
  const exact = setup(() => new Response(fakeBody([bytes(GITHUB_OAUTH_MAX_BYTES)], true).stream));
  const text = await (await exact.fetchFor("github-oauth")(DEVICE_CODE, POST)).text();
  assert.equal(text.length, GITHUB_OAUTH_MAX_BYTES);
});

test("a Content-Length past the cap is refused before the body is read", async () => {
  const body = fakeBody([bytes(10)], false);
  const declared = String(PURPOSES["threat-kev"].maxBytes + 1);
  const { timer, fetchFor } = setup(
    () => new Response(body.stream, { headers: { "content-length": declared } }),
  );
  await assert.rejects(
    fetchFor("threat-kev")("https://www.cisa.gov/kev.json"),
    isNetError("too_large"),
  );
  assert.equal(body.cancelled(), true);
  assert.equal(timer.active(), 0);
});

test("a caller's abort comes back as the caller's own reason", async () => {
  const reason = new Error("stopped by the caller");
  const before = setup(() => new Response("ok"));
  const aborted = AbortSignal.abort(reason);
  await assert.rejects(
    before.fetchFor("github-api")("https://api.github.com/user", { signal: aborted }),
    (error) => error === reason,
  );
  assert.equal(before.fake.calls.length, 0, "an aborted request is never sent");
  assert.equal(before.timer.active(), 0);

  const during = setup(never);
  const controller = new AbortController();
  const pending = during.fetchFor("github-api")("https://api.github.com/user", {
    signal: controller.signal,
  });
  controller.abort(reason);
  await assert.rejects(settlesSoon(pending), (error) => error === reason);
  assert.equal(during.fake.calls[0]?.signal.aborted, true);
  assert.equal(during.timer.active(), 0);

  const body = fakeBody([bytes(5)], false);
  const reading = setup(() => new Response(body.stream));
  const late = new AbortController();
  const response = await reading.fetchFor("threat-kev")("https://www.cisa.gov/kev.json", {
    signal: late.signal,
  });
  const reader = response.body?.getReader();
  assert.ok(reader);
  await reader.read();
  late.abort(reason);
  await assert.rejects(settlesSoon(reader.read()), (error) => error === reason);
  assert.equal(body.cancelled(), true);
});

test("network failures become NetError network, with only a safe code", async () => {
  const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.github.com"), {
    code: "ENOTFOUND",
  });
  const { fetchFor } = setup(() => {
    throw new TypeError("fetch failed", { cause });
  });
  const error = await fetchFor("github-api")("https://api.github.com/repos/o/private?x=1").catch(
    (failure: unknown) => failure,
  );
  assert.ok(error instanceof NetError && error.code === "network");
  assert.match(error.message, /api\.github\.com \(ENOTFOUND\)/);
  assert.ok(!error.message.includes("private"));

  const odd = Object.assign(new Error("x"), { code: "x\u001b[31m" });
  const oddSetup = setup(() => Promise.reject(new TypeError("fetch failed", { cause: odd })));
  const plain = await oddSetup
    .fetchFor("github-api")("https://api.github.com/user")
    .catch((failure: unknown) => failure);
  assert.ok(plain instanceof NetError && !plain.message.includes("\u001b"));
});
