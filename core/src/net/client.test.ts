import assert from "node:assert/strict";
import { test } from "node:test";
import { credentialUrl } from "../../test/fixtures/secrets.ts";
import { createNet, type NetOptions } from "./client.ts";
import { findNetError, NetError } from "./errors.ts";
import { type NetPurpose, PURPOSES } from "./purposes.ts";
import { fakeFetch, fakeTimer } from "./test-fakes.ts";

function setup(options: Partial<NetOptions> = {}) {
  const fake = fakeFetch(() => new Response("ok"));
  const timer = fakeTimer();
  const net = createNet({
    version: "0.1.0",
    fetch: fake.fetch,
    startTimer: timer.startTimer,
    ...options,
  });
  return { net, fake, timer };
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

const DOCUMENTED: [NetPurpose, string, string][] = [
  ["github-oauth", "POST", "https://github.com/login/device/code"],
  ["github-oauth", "POST", "https://github.com/login/oauth/access_token"],
  ["github-api", "GET", "https://api.github.com/user/installations"],
  ["github-tarball", "GET", "https://api.github.com/repos/o/r/tarball/0123abcd"],
  ["scanner-download", "GET", "https://github.com/google/osv-scanner/releases/download/v2.7.1/a"],
  ["threat-kev", "GET", "https://www.cisa.gov/sites/default/files/feeds/kev.json"],
  ["threat-epss", "GET", "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz"],
  ["osv-query", "POST", "https://api.osv.dev/v1/query"],
  ["ai-anthropic", "POST", "https://api.anthropic.com/v1/messages"],
  ["ai-anthropic", "GET", "https://api.anthropic.com/v1/models"],
  ["ai-openai", "POST", "https://api.openai.com/v1/chat/completions"],
  ["ai-gemini", "POST", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"],
  ["ai-ollama", "POST", "http://127.0.0.1:11434/v1/chat/completions"],
  ["ai-compatible", "GET", "https://llm.example.com/v1/models"],
];

test("every purpose reaches its documented address", async () => {
  const { net, fake } = setup({
    ollamaBaseUrl: () => "http://127.0.0.1:11434/v1/",
    compatibleBaseUrl: () => "https://llm.example.com/v1",
  });
  for (const [purpose, method, url] of DOCUMENTED) {
    const body = method === "POST" ? "{}" : undefined;
    const response = await net.forPurpose(purpose)(url, { method, body });
    assert.equal(await response.text(), "ok", purpose);
    assert.equal(fake.calls.at(-1)?.url, url, purpose);
    assert.equal(fake.calls.at(-1)?.method, method, purpose);
  }
});

test("every purpose has a timeout and a size cap, and https except local AI", () => {
  for (const [purpose, rule] of Object.entries(PURPOSES)) {
    assert.ok(rule.timeoutMs > 0 && rule.maxBytes > 0, purpose);
    for (const origin of [...rule.origins, ...rule.redirectTargets]) {
      assert.ok(origin.startsWith("https://"), `${purpose} ${origin}`);
    }
  }
});

test("hosts outside a purpose are refused before anything is sent", async () => {
  const { net, fake } = setup();
  const cases: [NetPurpose, string][] = [
    ["github-api", "https://evil.example/user"],
    ["github-api", "https://api.osv.dev/v1/query"],
    ["github-tarball", "https://codeload.github.com/o/r/legacy.tar.gz/main"],
    ["scanner-download", "https://release-assets.githubusercontent.com/x"],
    ["threat-kev", "https://cisa.gov/feeds/kev.json"],
    ["ai-openai", "https://api.anthropic.com/v1/messages"],
  ];
  for (const [purpose, url] of cases) {
    const error = await refusal(net.forPurpose(purpose)(url));
    assert.equal(error.code, "host_not_allowed", url);
    assert.equal(error.purpose, purpose);
  }
  assert.equal(fake.calls.length, 0);
});

test("look-alike hosts never match: no suffix, prefix, dot, port or IP tricks", async () => {
  const { net, fake } = setup();
  const github = net.forPurpose("github-api");
  const cases: [string, string][] = [
    ["https://api.github.com.evil.example/user", "host_not_allowed"],
    ["https://evilapi.github.com/user", "host_not_allowed"],
    ["https://x.api.github.com/user", "host_not_allowed"],
    ["https://github.com/user", "host_not_allowed"],
    ["https://api.github.com./user", "host_not_allowed"],
    ["https://xn--pi-6kc.github.com/user", "host_not_allowed"],
    ["https://аpi.github.com/user", "bad_url"],
    ["https://ａpi.github.com/user", "bad_url"],
    ["https://api.github.com:8443/user", "host_not_allowed"],
    ["https://140.82.112.6/user", "host_not_allowed"],
    ["https://[::ffff:8c52:7006]/user", "host_not_allowed"],
    ["https://evil.example@api.github.com/user", "url_credentials"],
    ["https://api.github.com@evil.example/user", "url_credentials"],
    ["https://api.github.com%2eevil.example/user", "bad_url"],
    ["https://api.github.com\\@evil.example/user", "bad_url"],
    ["/user", "bad_url"],
    ["//api.github.com/user", "bad_url"],
  ];
  for (const [url, code] of cases) {
    assert.equal((await refusal(github(url))).code, code, url);
  }
  assert.equal(fake.calls.length, 0);
  await github("https://API.GITHUB.COM/user");
  assert.equal(fake.calls[0]?.url, "https://api.github.com/user", "upper case is folded");
});

test("plain http is refused for https purposes", async () => {
  const { net, fake } = setup();
  const cases: [NetPurpose, string][] = [
    ["github-api", "http://api.github.com/user"],
    ["threat-kev", "http://www.cisa.gov/sites/default/files/feeds/kev.json"],
    ["ai-anthropic", "http://api.anthropic.com/v1/messages"],
    ["scanner-download", "http://github.com/o/r/releases/download/v1/a"],
  ];
  for (const [purpose, url] of cases) {
    assert.equal((await refusal(net.forPurpose(purpose)(url))).code, "scheme_not_allowed", url);
  }
  assert.equal(fake.calls.length, 0);
});

test("Ollama over http reaches only the configured loopback address", async () => {
  const { net, fake } = setup({ ollamaBaseUrl: () => "http://127.0.0.1:11434/v1/" });
  const ollama = net.forPurpose("ai-ollama");
  const cases: [string, string][] = [
    ["http://localhost:11434/v1/models", "host_not_allowed"],
    ["http://[::1]:11434/v1/models", "host_not_allowed"],
    ["http://host.docker.internal:11434/v1/models", "host_not_allowed"],
    ["http://127.0.0.1:11435/v1/models", "host_not_allowed"],
    ["https://127.0.0.1:11434/v1/models", "scheme_not_allowed"],
    ["http://127.0.0.2:11434/v1/models", "scheme_not_allowed"],
    ["http://2130706433:11434/v1/models", "bad_url"],
    ["http://0x7f000001:11434/v1/models", "bad_url"],
    ["http://127.1:11434/v1/models", "bad_url"],
    ["http://[::ffff:127.0.0.1]:11434/v1/models", "bad_url"],
    ["http://[0:0:0:0:0:0:0:1]:11434/v1/models", "bad_url"],
  ];
  for (const [url, code] of cases) {
    assert.equal((await refusal(ollama(url))).code, code, url);
  }
  assert.equal(fake.calls.length, 0);
  await ollama("http://127.0.0.1:11434/v1/models");
  assert.equal(fake.calls.length, 1);
});

test("host.docker.internal is reached only in Docker mode", async () => {
  const base = () => "http://host.docker.internal:11434/v1/";
  const url = "http://host.docker.internal:11434/v1/models";
  for (const purpose of ["ai-ollama", "ai-compatible"] as const) {
    const npx = setup({ ollamaBaseUrl: base, compatibleBaseUrl: base });
    assert.equal((await refusal(npx.net.forPurpose(purpose)(url))).code, "not_configured");
    assert.equal(npx.fake.calls.length, 0, purpose);
    const docker = setup({ mode: "docker", ollamaBaseUrl: base, compatibleBaseUrl: base });
    await docker.net.forPurpose(purpose)(url);
    assert.equal(docker.fake.calls.length, 1, purpose);
  }
});

test("methods outside a purpose are refused", async () => {
  const { net, fake } = setup();
  const cases: [NetPurpose, string, string][] = [
    ["github-api", "DELETE", "https://api.github.com/user"],
    ["github-api", "POST", "https://api.github.com/user"],
    ["github-oauth", "GET", "https://github.com/login/device/code"],
    ["osv-query", "GET", "https://api.osv.dev/v1/query"],
    ["threat-kev", "PUT", "https://www.cisa.gov/kev.json"],
    ["ai-openai", "PATCH", "https://api.openai.com/v1/models"],
  ];
  for (const [purpose, method, url] of cases) {
    const body = method === "GET" || method === "DELETE" ? undefined : "{}";
    const error = await refusal(net.forPurpose(purpose)(url, { method, body }));
    assert.equal(error.code, "method_not_allowed", `${purpose} ${method}`);
  }
  assert.equal(fake.calls.length, 0);
});

test("User-Agent is patchit's, and the SDKs' platform headers are dropped", async () => {
  const { net, fake } = setup();
  await net.forPurpose("ai-anthropic")("https://api.anthropic.com/v1/messages", {
    method: "POST",
    body: "{}",
    headers: {
      "user-agent": "Anthropic/JS 1.8.0",
      "x-stainless-os": "Windows",
      "x-stainless-runtime-version": "v24.22.2",
      "x-api-key": "test-key",
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
  });
  const sent = fake.calls[0]?.headers;
  assert.equal(sent?.get("user-agent"), "patchit/0.1.0");
  assert.equal(sent?.get("x-stainless-os"), null);
  assert.equal(sent?.get("x-stainless-runtime-version"), null);
  assert.equal(sent?.get("x-api-key"), "test-key");
  assert.equal(sent?.get("anthropic-version"), "2023-06-01");
  assert.equal(await fake.calls[0]?.text(), "{}");
  await net.forPurpose("threat-kev")("https://www.cisa.gov/kev.json");
  assert.equal(fake.calls[1]?.headers.get("user-agent"), "patchit/0.1.0");
});

test("purposes that need no credentials refuse a request carrying one", async () => {
  const { net, fake } = setup();
  const cases: [NetPurpose, string, Record<string, string>][] = [
    ["threat-kev", "https://www.cisa.gov/kev.json", { authorization: "Bearer ghu_x" }],
    ["scanner-download", "https://github.com/o/r/releases/download/v1/a", { cookie: "s=1" }],
    ["osv-query", "https://api.osv.dev/v1/query", { "x-api-key": "k" }],
    ["github-oauth", "https://github.com/login/device/code", { authorization: "token x" }],
  ];
  for (const [purpose, url, headers] of cases) {
    const method = PURPOSES[purpose].methods[0];
    const body = method === "POST" ? "{}" : undefined;
    const error = await refusal(net.forPurpose(purpose)(url, { method, headers, body }));
    assert.equal(error.code, "credentials_not_allowed", purpose);
  }
  assert.equal(fake.calls.length, 0);
});

test("a header the platform refuses never echoes its value", async () => {
  const { net, fake } = setup();
  const headers = { authorization: "Bearer s3cr3t\u0000x" };
  await assert.rejects(
    net.forPurpose("github-api")("https://api.github.com/user", { headers }),
    (error) => error instanceof TypeError && !error.message.includes("s3cr3t"),
  );
  assert.equal(fake.calls.length, 0);
});

test("URL and Request inputs get the same checks", async () => {
  const { net, fake } = setup();
  const github = net.forPurpose("github-api");
  await github(new URL("https://api.github.com/user"));
  await github(new Request("https://api.github.com/user", { headers: { accept: "a/b" } }));
  assert.equal(fake.calls[1]?.headers.get("accept"), "a/b");
  const error = await refusal(
    github(new URL(credentialUrl("https", "u", "s3cr3t", "api.github.com/user"))),
  );
  assert.equal(error.code, "url_credentials");
  assert.ok(!error.message.includes("s3cr3t"));
  assert.equal(
    (await refusal(github(new Request("https://evil.example/")))).code,
    "host_not_allowed",
  );
  assert.equal(fake.calls.length, 2);
});

test("openai-compatible is refused until a base URL is set, then reaches only that host", async () => {
  let baseUrl: string | null = null;
  const { net, fake } = setup({ compatibleBaseUrl: () => baseUrl });
  const compatible = net.forPurpose("ai-compatible");
  const unset = await refusal(compatible("https://llm.example.com/v1/models"));
  assert.equal(unset.code, "not_configured");
  const never = setup().net.forPurpose("ai-compatible");
  assert.equal((await refusal(never("https://llm.example.com/v1/models"))).code, "not_configured");

  baseUrl = "https://llm.example.com/v1";
  await compatible("https://llm.example.com/v1/models");
  const cases: [string, string][] = [
    ["https://llm.example.com:8443/v1/models", "host_not_allowed"],
    ["https://other.example/v1/models", "host_not_allowed"],
    ["https://llm.example.com.evil.example/v1/models", "host_not_allowed"],
    ["https://api.openai.com/v1/models", "host_not_allowed"],
    ["http://llm.example.com/v1/models", "scheme_not_allowed"],
  ];
  for (const [url, code] of cases) assert.equal((await refusal(compatible(url))).code, code, url);

  baseUrl = "http://localhost:1234/v1";
  await compatible("http://localhost:1234/v1/models");
  const ipForName = await refusal(compatible("http://127.0.0.1:1234/v1/models"));
  assert.equal(ipForName.code, "host_not_allowed");
  const oldHost = await refusal(compatible("https://llm.example.com/v1/models"));
  assert.equal(oldHost.code, "host_not_allowed", "a changed URL drops the old host");

  for (const bad of [
    "http://llm.example.com/v1",
    credentialUrl("https", "u", "s3cr3t", "llm.example.com/v1"),
  ]) {
    baseUrl = bad;
    const error = await refusal(compatible("https://llm.example.com/v1/models"));
    assert.equal(error.code, "not_configured", bad);
    assert.ok(!error.message.includes("s3cr3t"));
  }
  assert.equal(fake.calls.length, 2);
});

test("errors name the purpose and host, never the path, query or user info", async () => {
  const { net } = setup();
  const error = await refusal(
    net.forPurpose("github-api")(
      "https://api.github.com.evil.example/repos/private-repo?token=t0k",
    ),
  );
  assert.equal(error.host, "api.github.com.evil.example");
  assert.ok(!error.message.includes("private-repo") && !error.message.includes("t0k"));
  const wrapped = new Error("SDK", { cause: new Error("inner", { cause: error }) });
  assert.equal(findNetError(wrapped), error);
  assert.equal(findNetError(new Error("other")), null);
});

test("misuse is a bug: unknown purposes and odd versions throw at once", () => {
  const { net } = setup();
  assert.throws(() => net.forPurpose("git" as NetPurpose), TypeError);
  const fake = fakeFetch(() => new Response("ok"));
  assert.throws(
    () => createNet({ version: "0.1.0 (Windows NT 10.0; x64)", fetch: fake.fetch }),
    TypeError,
  );
});
