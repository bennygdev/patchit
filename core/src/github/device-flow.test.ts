import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_ID, USER_CODE } from "../../test/fixtures/github/fake-github.ts";
import { assertNoSecrets, harness, START } from "../../test/fixtures/github/fakes.ts";
import { deviceFlowStart, deviceFlowStatus } from "../api/github.ts";
import { slowerInterval } from "./device-flow.ts";
import { parseStoredToken } from "./token.ts";

const pending = { error: "authorization_pending", error_description: "still waiting" };

async function started(h: ReturnType<typeof harness>) {
  const result = await h.flows.start();
  assert.ok(result.ok, "the flow should start");
  return result.flow;
}

test("start, then pending, then connected, with the token stored and nothing leaked", async () => {
  const h = harness();
  const seen: string[] = [];
  let flowId = "";
  h.github.poll = (count) => {
    seen.push(h.flows.status(flowId)?.state ?? "missing");
    return count < 3 ? pending : "grant";
  };
  const flow = await started(h);
  flowId = flow.flowId;
  assert.equal(deviceFlowStart.safeParse(flow).success, true);
  assert.equal(flow.userCode, USER_CODE);
  assert.equal(flow.verificationUri, "https://github.com/login/device");
  assert.equal(flow.intervalSeconds, 5);
  assert.equal(flow.expiresAt, new Date(START + 900_000).toISOString());
  await h.flows.settled(flowId);

  const status = h.flows.status(flowId);
  assert.deepEqual(status, {
    state: "connected",
    expiresAt: flow.expiresAt,
    login: "sam-lee",
    error: null,
  });
  assert.equal(deviceFlowStatus.safeParse(status).success, true);
  assert.deepEqual(seen, ["pending", "pending", "pending"]);
  assert.deepEqual(h.clock.sleeps, [5000, 5000, 5000]);
  assert.deepEqual(h.connected, ["sam-lee"]);
  assert.equal(parseStoredToken(h.store.value ?? "")?.kind, "app");

  // DESIGN.md §11.4: the client ID alone, in the body, never a secret
  const [code, ...polls] = h.github.requests.filter((r) => r.url.startsWith("https://github.com"));
  assert.equal(code?.url, "https://github.com/login/device/code");
  assert.equal(code?.body, `client_id=${CLIENT_ID}`);
  assert.equal(polls.length, 3);
  for (const poll of polls) {
    const form = new URLSearchParams(poll.body);
    assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:device_code");
    assert.equal(form.has("client_secret"), false);
    assert.equal(poll.headers.get("authorization"), null);
  }
  assertNoSecrets([flow, status, h.lines], h.github.secrets);
});

test("slow_down adds 5 seconds, or takes GitHub's longer interval", async () => {
  const h = harness();
  const replies = [pending, { error: "slow_down" }, { error: "slow_down", interval: 20 }];
  h.github.poll = (count) => replies[count - 1] ?? "grant";
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  assert.equal(h.flows.status(flow.flowId)?.state, "connected");
  assert.deepEqual(h.clock.sleeps, [5000, 5000, 10000, 20000]);
  assert.equal(slowerInterval(10, 5), 15, "a shorter interval from GitHub never speeds polling up");
  assert.equal(slowerInterval(598, null), 600);
});

test("an interval under 5 seconds from GitHub is raised to 5", async () => {
  const h = harness();
  h.github.deviceReply = {
    device_code: "3584d83530557fdd1f46af8289938c8ef79f9dc5",
    user_code: USER_CODE,
    verification_uri: "https://github.com/login/device",
    expires_in: 900,
    interval: 0,
  };
  h.github.poll = (count) => (count < 2 ? pending : "grant");
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  assert.equal(flow.intervalSeconds, 5);
  assert.deepEqual(h.clock.sleeps, [5000, 5000]);
});

test("the flow expires at 900 seconds by its own clock, even while GitHub says pending", async () => {
  const h = harness();
  h.github.poll = () => (h.clock.now() - START >= 1_200_000 ? { error: "expired_token" } : pending);
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  const status = h.flows.status(flow.flowId);
  assert.equal(status?.state, "expired");
  assert.equal(h.clock.now() - START, 900_000);
  assert.equal(h.github.polls, 179);
  assert.equal(h.store.value, null);
});

test("GitHub's expired_token and token_expired both end the flow as expired", async () => {
  for (const error of ["expired_token", "token_expired"]) {
    const h = harness();
    h.github.poll = () => ({ error });
    const flow = await started(h);
    await h.flows.settled(flow.flowId);
    assert.equal(h.flows.status(flow.flowId)?.state, "expired");
  }
});

test("access_denied is denied, and stores nothing", async () => {
  const h = harness();
  h.github.poll = (count) => (count < 2 ? pending : { error: "access_denied" });
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  assert.deepEqual(h.flows.status(flow.flowId), {
    state: "denied",
    expiresAt: flow.expiresAt,
    login: null,
    error: null,
  });
  assert.equal(h.store.value, null);
  assert.deepEqual(h.connected, []);
});

test("GitHub's other errors fail the flow with their code and a plain message", async () => {
  const cases = [
    "device_flow_disabled",
    "incorrect_device_code",
    "unsupported_grant_type",
    "incorrect_client_credentials",
  ];
  for (const code of cases) {
    const h = harness();
    h.github.poll = () => ({ error: code, error_description: "detail from GitHub" });
    const flow = await started(h);
    await h.flows.settled(flow.flowId);
    const status = h.flows.status(flow.flowId);
    assert.equal(status?.state, "failed");
    assert.equal(status?.error?.code, code);
    assert.doesNotMatch(status?.error?.message ?? "", /detail from GitHub/);
    assertNoSecrets(status, h.github.secrets);
  }
});

test("an error code that isn't plain words is reported as unknown_error, not echoed", async () => {
  const h = harness();
  h.github.poll = () => ({ error: `leak ${"3584d83530557fdd1f46af8289938c8ef79f9dc5"}` });
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  const status = h.flows.status(flow.flowId);
  assert.equal(status?.error?.code, "unknown_error");
  assertNoSecrets(status, h.github.secrets);
});

test("a missing client ID is github_app_not_configured, and nothing is sent", async () => {
  const h = harness();
  h.settings.clientId = null;
  const result = await h.flows.start();
  assert.equal(result.ok, false);
  assert.equal(result.ok ? null : result.code, "github_app_not_configured");
  assert.equal(h.github.requests.length, 0);
});

test("with no writable key store the flow doesn't start", async () => {
  const h = harness();
  h.store.canWrite = false;
  const result = await h.flows.start();
  assert.equal(result.ok ? null : result.code, "store_unavailable");
  assert.equal(h.github.requests.length, 0);
});

test("a refused or malformed device-code answer fails the start", async () => {
  const replies = [
    { error: "device_flow_disabled" },
    { device_code: "abc", user_code: USER_CODE, expires_in: 900, interval: 5 },
    {
      device_code: "abc",
      user_code: USER_CODE,
      verification_uri: "https://github.example/login/device",
      expires_in: 900,
      interval: 5,
    },
    {
      device_code: "abc",
      user_code: "<script>",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
    },
    new Response("<html>down</html>", { status: 503 }),
  ];
  for (const reply of replies) {
    const h = harness();
    h.github.deviceReply = reply;
    const result = await h.flows.start();
    assert.equal(result.ok ? null : result.code, "upstream");
    assertNoSecrets(result, h.github.secrets);
  }
});

test("starting another flow cancels the first; cancel stops the polling", async () => {
  const h = harness();
  h.github.poll = () => pending;
  const first = await started(h);
  const second = await started(h);
  assert.equal(h.flows.status(first.flowId)?.state, "cancelled");
  assert.equal(h.flows.status(second.flowId)?.state, "pending");
  assert.equal(h.flows.cancel(second.flowId), true);
  const polls = h.github.polls;
  await Promise.all([h.flows.settled(first.flowId), h.flows.settled(second.flowId)]);
  assert.equal(h.github.polls, polls, "a cancelled flow never polls again");
  assert.equal(h.flows.status(second.flowId)?.state, "cancelled");
  assert.ok(h.clock.now() - START < 900_000, "neither flow ran on to its expiry");
  assert.equal(h.flows.cancel("6acab32a-9a1c-4f01-b754-62db46c29f61"), false);
});

test("a few failed polls are retried; five in a row fail the flow", async () => {
  const flaky = harness();
  flaky.github.poll = (count) =>
    count < 3 ? new Response("bad gateway", { status: 502 }) : "grant";
  const ok = await started(flaky);
  await flaky.flows.settled(ok.flowId);
  assert.equal(flaky.flows.status(ok.flowId)?.state, "connected");

  const down = harness();
  down.github.poll = () => new Response("bad gateway", { status: 502 });
  const failed = await started(down);
  await down.flows.settled(failed.flowId);
  assert.equal(down.flows.status(failed.flowId)?.error?.code, "upstream_error");
  assert.equal(down.github.polls, 5);
});

test("a key store that fails at the end fails the flow, with no token in what's shown", async () => {
  const h = harness();
  h.store.throwOnSet = (value) => new Error(`keyring said no to ${value}`);
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  const status = h.flows.status(flow.flowId);
  assert.equal(status?.state, "failed");
  assert.equal(status?.error?.code, "key_store_unavailable");
  assertNoSecrets([status, h.lines], h.github.secrets);
});

test("a flow that can't read the login still connects, with no login", async () => {
  const h = harness();
  h.github.login = "not a login!";
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  assert.equal(h.flows.status(flow.flowId)?.state, "connected");
  assert.equal(h.flows.status(flow.flowId)?.login, null);
  assert.deepEqual(h.connected, [null]);
});

test("an app with token expiry off is stored with no refresh token or dates", async () => {
  const h = harness();
  h.github.poll = () => ({
    access_token: h.github.issue().access,
    token_type: "bearer",
    scope: "",
  });
  const flow = await started(h);
  await h.flows.settled(flow.flowId);
  assert.equal(h.flows.status(flow.flowId)?.login, "sam-lee");
  assert.deepEqual(await h.auth.connection(), {
    connected: true,
    method: "app",
    accessExpiresAt: null,
    refreshExpiresAt: null,
  });
});
