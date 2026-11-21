import assert from "node:assert/strict";
import { test } from "node:test";
import { credentialUrl, fakeSecret } from "../../test/fixtures/secrets.ts";
import { createNet } from "./client.ts";
import { NetError } from "./errors.ts";
import { startRealTimer } from "./life.ts";
import type { NetPurpose, NetRule } from "./purposes.ts";
import { send } from "./send.ts";
import { fakeBody, fakeFetch, fakeTimer, type Route, redirectTo } from "./test-fakes.ts";

function setup(route: Route) {
  const fake = fakeFetch(route);
  const net = createNet({
    version: "0.1.0",
    fetch: fake.fetch,
    startTimer: fakeTimer().startTimer,
  });
  return { fake, fetchFor: (purpose: NetPurpose) => net.forPurpose(purpose) };
}

async function refusal(promise: Promise<unknown>): Promise<NetError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof NetError) return error;
    throw error;
  }
  assert.fail("expected a NetError");
}

const TARBALL = "https://api.github.com/repos/o/r/tarball/0123abcd";
const CODELOAD = "https://codeload.github.com/o/r/legacy.tar.gz/0123abcd?token=SHORTLIVED";

test("the tarball redirect to codeload drops the token and every other credential", async () => {
  const { fake, fetchFor } = setup((request) =>
    request.url === TARBALL ? redirectTo(CODELOAD) : new Response("tarball"),
  );
  const response = await fetchFor("github-tarball")(TARBALL, {
    headers: {
      authorization: fakeSecret("Bearer ghu", "_secret"),
      cookie: "session=1",
      "x-api-key": "k",
      "x-goog-api-key": "g",
      "anthropic-api-key": "a",
      "x-github-api-version": "2022-11-28",
      accept: "application/vnd.github+json",
      "accept-encoding": "gzip",
    },
  });
  assert.equal(await response.text(), "tarball");
  assert.equal(response.url, "", "the final link, a credential itself, isn't handed back");
  const [first, second] = fake.calls;
  assert.equal(first?.headers.get("authorization"), fakeSecret("Bearer ghu", "_secret"));
  assert.equal(second?.url, CODELOAD);
  assert.deepEqual([...(second?.headers.keys() ?? [])].sort(), [
    "accept",
    "accept-encoding",
    "user-agent",
  ]);
  assert.equal(second?.headers.get("user-agent"), "patchit/0.1.0");
});

test("the release-asset redirect keeps only safe headers", async () => {
  const asset = "https://github.com/google/osv-scanner/releases/download/v2.7.1/a";
  const target = "https://release-assets.githubusercontent.com/github-production/1?sig=x";
  const { fake, fetchFor } = setup((request) =>
    request.url === asset ? redirectTo(target) : new Response("binary"),
  );
  const headers = { "x-session-token": "t", "if-none-match": '"e"', accept: "*/*" };
  assert.equal(await (await fetchFor("scanner-download")(asset, { headers })).text(), "binary");
  const second = fake.calls[1];
  assert.equal(second?.url, target);
  assert.equal(second?.headers.get("x-session-token"), null);
  assert.equal(second?.headers.get("if-none-match"), null);
  assert.equal(second?.headers.get("accept"), "*/*");
});

test("a same-host redirect keeps the token, a later cross-host hop drops it", async () => {
  const renamed = "https://api.github.com/repositories/1/tarball/0123abcd";
  const { fake, fetchFor } = setup((request) => {
    if (request.url === TARBALL) return redirectTo(renamed, 301);
    if (request.url === renamed) return redirectTo(CODELOAD);
    return new Response("tarball");
  });
  await fetchFor("github-tarball")(TARBALL, {
    headers: { authorization: fakeSecret("Bearer ghu", "_secret") },
  });
  const tokens = fake.calls.map((request) => request.headers.get("authorization"));
  assert.deepEqual(tokens, [
    fakeSecret("Bearer ghu", "_secret"),
    fakeSecret("Bearer ghu", "_secret"),
    null,
  ]);
});

test("EPSS's relative redirects resolve on its host, with conditional headers kept", async () => {
  const current = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz";
  const dated = "https://epss.empiricalsecurity.com/epss_scores-2026-11-20.csv.gz";
  for (const location of ["epss_scores-2026-11-20.csv.gz", "/epss_scores-2026-11-20.csv.gz"]) {
    const { fake, fetchFor } = setup((request) =>
      request.url === current ? redirectTo(location) : new Response("gz"),
    );
    const headers = {
      "if-none-match": '"abc"',
      "if-modified-since": "Thu, 20 Nov 2026 00:00:00 GMT",
    };
    assert.equal(await (await fetchFor("threat-epss")(current, { headers })).text(), "gz");
    assert.equal(fake.calls[1]?.url, dated, location);
    assert.equal(fake.calls[1]?.headers.get("if-none-match"), '"abc"');
    assert.ok(fake.calls[1]?.headers.get("if-modified-since"));
  }
});

test("a 304 comes back as it is", async () => {
  const kev = "https://www.cisa.gov/sites/default/files/feeds/kev.json";
  const { fake, fetchFor } = setup(
    () => new Response(null, { status: 304, headers: { etag: '"abc"' } }),
  );
  const response = await fetchFor("threat-kev")(kev, { headers: { "if-none-match": '"abc"' } });
  assert.equal(response.status, 304);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("etag"), '"abc"');
  assert.equal(fake.calls[0]?.headers.get("if-none-match"), '"abc"');
});

test("redirects to hosts outside the purpose's targets are refused", async () => {
  const cases: [NetPurpose, string, string][] = [
    ["github-tarball", TARBALL, "https://evil.example/o/r?token=SHORTLIVED"],
    ["github-tarball", TARBALL, "//evil.example/x"],
    ["github-tarball", TARBALL, "https://codeload.github.com.evil.example/x"],
    ["github-tarball", TARBALL, "https://codeload.github.com:444/x"],
    ["github-tarball", TARBALL, credentialUrl("https", "u", "p", "codeload.github.com/x")],
    ["github-tarball", TARBALL, "https://github.com/o/r/archive/x.tar.gz"],
    ["github-tarball", TARBALL, "\\\\evil.example\\x"],
    ["github-tarball", TARBALL, "file:///etc/passwd"],
    ["github-tarball", TARBALL, "https://codeload.github.com/a b"],
    [
      "scanner-download",
      "https://github.com/o/r/releases/download/v1/a",
      "https://objects.githubusercontent.com/x",
    ],
    [
      "scanner-download",
      "https://github.com/o/r/releases/download/v1/a",
      "/o/r/releases/download/v2/a",
    ],
    ["threat-kev", "https://www.cisa.gov/kev.json", "/kev-2.json"],
    ["github-api", "https://api.github.com/user", "https://codeload.github.com/x"],
  ];
  for (const [purpose, url, location] of cases) {
    const { fake, fetchFor } = setup(() => redirectTo(location));
    const error = await refusal(fetchFor(purpose)(url));
    assert.equal(error.code, "redirect_not_allowed", `${purpose} -> ${location}`);
    assert.ok(!error.message.includes("SHORTLIVED"), "the link never lands in a message");
    assert.equal(fake.calls.length, 1, location);
  }
});

test("AI purposes follow no redirect at all", async () => {
  const { fake, fetchFor } = setup(() => redirectTo("https://api.anthropic.com/v1/other", 307));
  const error = await refusal(
    fetchFor("ai-anthropic")("https://api.anthropic.com/v1/messages", {
      method: "POST",
      body: "{}",
    }),
  );
  assert.equal(error.code, "redirect_not_allowed");
  assert.equal(fake.calls.length, 1);
});

test("https never redirects down to http", async () => {
  for (const location of ["http://codeload.github.com/o/r", "http://127.0.0.1:11434/"]) {
    const { fake, fetchFor } = setup(() => redirectTo(location));
    const error = await refusal(fetchFor("github-tarball")(TARBALL));
    assert.equal(error.code, "insecure_redirect", location);
    assert.equal(fake.calls.length, 1);
  }
});

test("three redirects are followed, a fourth is refused", async () => {
  const hops = (count: number): Route => {
    let seen = 0;
    return () => (seen++ < count ? redirectTo(`/hop/${seen}`) : new Response("end"));
  };
  const three = setup(hops(3));
  assert.equal(
    await (await three.fetchFor("github-api")("https://api.github.com/user")).text(),
    "end",
  );
  assert.equal(three.fake.calls.length, 4);
  const four = setup(hops(4));
  const error = await refusal(four.fetchFor("github-api")("https://api.github.com/user"));
  assert.equal(error.code, "too_many_redirects");
  assert.equal(four.fake.calls.length, 4);
});

test("only 301, 302, 303, 307 and 308 with a Location are redirects", async () => {
  const noLocation = setup(() => new Response("x", { status: 302 }));
  assert.equal(
    (await noLocation.fetchFor("github-api")("https://api.github.com/user")).status,
    302,
  );
  const choices = setup(() => redirectTo("https://evil.example/", 300));
  assert.equal((await choices.fetchFor("github-api")("https://api.github.com/user")).status, 300);
  assert.equal(choices.fake.calls.length, 1);
});

test("a redirect's own body is cancelled", async () => {
  const body = fakeBody([new Uint8Array(4)], false);
  const { fetchFor } = setup((request) =>
    request.url === TARBALL
      ? new Response(body.stream, { status: 302, headers: { location: CODELOAD } })
      : new Response("tarball"),
  );
  await fetchFor("github-tarball")(TARBALL);
  assert.equal(body.cancelled(), true);
});

test("a request with a body is never redirected", async () => {
  const rule: NetRule = {
    origins: ["https://api.github.com"],
    redirectTargets: ["https://api.github.com"],
    methods: ["POST"],
    credentials: true,
    timeoutMs: 1000,
    maxBytes: 1024,
  };
  const fake = fakeFetch(() => redirectTo("/again", 307));
  const deps = { fetch: fake.fetch, userAgent: "patchit/0.1.0", startTimer: startRealTimer };
  const init = { method: "POST", body: "{}" };
  const error = await refusal(send("test", rule, "https://api.github.com/x", init, deps));
  assert.equal(error.code, "redirect_not_allowed");
  assert.equal(fake.calls.length, 1);
});
