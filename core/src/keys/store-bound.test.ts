import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeKeychain } from "../../test/fixtures/keys/fake-keychain.ts";
import { openKeyStore } from "./store.ts";

const URL_A = "https://llm.example.com/v1/";
const PLANTED = "sk-planted-0123456789abcdef";
const npx = (keychain = fakeKeychain(), env: Record<string, string> = {}) =>
  openKeyStore({ mode: "npx", env, secretsDir: null, keychain });

describe("the openai-compatible key and its address", () => {
  test("is stored with its address and used only for that exact address", async () => {
    const keychain = fakeKeychain();
    const store = await npx(keychain);
    assert.deepEqual(await store.set("openai-compatible", "sk-compat", { baseUrl: URL_A }), {
      ok: true,
    });
    assert.deepEqual(JSON.parse(keychain.entries.get("openai-compatible") ?? ""), {
      baseUrl: URL_A,
      apiKey: "sk-compat",
    });
    assert.deepEqual(await store.use("openai-compatible", { baseUrl: URL_A }), {
      ok: true,
      value: "sk-compat",
      source: "keychain",
    });
    const others = [
      "https://llm.example.com/v1",
      "https://llm.example.com/v2/",
      "https://LLM.example.com/v1/",
      "https://llm.example.com:8443/v1/",
      "https://evil.example/v1/",
      `${URL_A} `,
    ];
    for (const baseUrl of others) {
      const result = await store.use("openai-compatible", { baseUrl });
      assert.equal(result.ok === false && result.reason, "other_url", baseUrl);
      const state = await store.has("openai-compatible", { baseUrl });
      assert.deepEqual(state, { set: false, source: "keychain", writable: true });
    }
    for (const result of [
      await store.use("openai-compatible"),
      await store.use("openai-compatible", { baseUrl: null }),
    ]) {
      assert.equal(result.ok === false && result.code, "provider_not_configured");
    }
    assert.deepEqual(await store.has("openai-compatible", { baseUrl: URL_A }), {
      set: true,
      source: "keychain",
      writable: true,
    });
  });

  test("can't be set without a valid address", async () => {
    const keychain = fakeKeychain();
    const store = await npx(keychain);
    for (const binding of [undefined, { baseUrl: null }, { baseUrl: "http://example.com/v1/" }]) {
      const result = await store.set("openai-compatible", "sk-compat", binding);
      assert.equal(result.ok === false && result.code, "provider_not_configured");
    }
    assert.equal(keychain.entries.size, 0);
  });

  test("a stored entry with a bad address or shape is unusable, not thrown", async () => {
    const keychain = fakeKeychain();
    const store = await npx(keychain);
    for (const planted of [
      "sk-plain-text",
      JSON.stringify({ baseUrl: "http://evil.example/v1/", apiKey: "sk-x" }),
      JSON.stringify({ baseUrl: URL_A }),
      JSON.stringify({ baseUrl: URL_A, apiKey: "sk-x", extra: 1 }),
    ]) {
      keychain.entries.set("openai-compatible", planted);
      const result = await store.use("openai-compatible", { baseUrl: URL_A });
      assert.equal(result.ok === false && result.reason, "corrupt", planted);
    }
  });

  test("from env, it's bound to PATCHIT_OPENAI_COMPATIBLE_BASE_URL", async () => {
    const env = {
      PATCHIT_OPENAI_COMPATIBLE_API_KEY: "sk-env-compat",
      PATCHIT_OPENAI_COMPATIBLE_BASE_URL: URL_A,
    };
    const store = await npx(fakeKeychain(), env);
    assert.equal(store.compatibleBaseUrl, URL_A);
    assert.deepEqual(await store.use("openai-compatible", { baseUrl: URL_A }), {
      ok: true,
      value: "sk-env-compat",
      source: "env",
    });
    const other = await store.use("openai-compatible", { baseUrl: "https://evil.example/v1/" });
    assert.equal(other.ok === false && other.reason, "other_url");
  });

  test("from env without its address, it's never used", async () => {
    const store = await npx(fakeKeychain(), { PATCHIT_OPENAI_COMPATIBLE_API_KEY: "sk-env" });
    const result = await store.use("openai-compatible", { baseUrl: URL_A });
    assert.deepEqual(result.ok === false && [result.code, result.reason], [
      "provider_not_configured",
      "no_base_url",
    ]);
    assert.deepEqual(await store.has("openai-compatible", { baseUrl: URL_A }), {
      set: false,
      source: "env",
      writable: false,
    });
  });

  test("while the address comes from env, a key set here must use that address", async () => {
    const store = await npx(fakeKeychain(), { PATCHIT_OPENAI_COMPATIBLE_BASE_URL: URL_A });
    const other = await store.set("openai-compatible", "sk-x", { baseUrl: "https://b.example/" });
    assert.equal(other.ok === false && other.reason, "base_url_fixed");
    assert.deepEqual(await store.set("openai-compatible", "sk-x", { baseUrl: URL_A }), {
      ok: true,
    });
  });
});

describe("the github token", () => {
  const APP = {
    kind: "app",
    accessToken: "ghu_test",
    refreshToken: "ghr_test",
    accessExpiresAt: "2026-11-21T08:00:00Z",
    refreshExpiresAt: "2027-05-21T00:00:00Z",
  } as const;

  test("round-trips the token JSON", async () => {
    const store = await npx();
    assert.deepEqual(await store.setGithubToken(APP), { ok: true });
    assert.deepEqual(await store.useGithubToken(), { ok: true, value: APP, source: "keychain" });
    assert.deepEqual(await store.has("github"), { set: true, source: "keychain", writable: true });
    assert.deepEqual(await store.delete("github"), { ok: true });
    assert.equal((await store.has("github")).set, false);
  });

  test("PATCHIT_GITHUB_TOKEN is a plain PAT", async () => {
    const store = await npx(fakeKeychain(), { PATCHIT_GITHUB_TOKEN: "github_pat_test" });
    assert.deepEqual(await store.useGithubToken(), {
      ok: true,
      value: { kind: "pat", accessToken: "github_pat_test" },
      source: "env",
    });
  });

  test("a corrupt entry is reported, not thrown, and can still be deleted", async () => {
    const keychain = fakeKeychain();
    const store = await npx(keychain);
    for (const planted of [
      "{not json",
      "null",
      JSON.stringify({ kind: "app" }),
      JSON.stringify({ ...APP, kind: "oauth" }),
      JSON.stringify({ ...APP, accessToken: "ghu_a\nghu_b" }),
      JSON.stringify({ ...APP, accessExpiresAt: "tomorrow" }),
      JSON.stringify({ ...APP, scope: "repo" }),
    ]) {
      keychain.entries.set("github", planted);
      const result = await store.useGithubToken();
      assert.deepEqual(result.ok === false && [result.code, result.reason], [
        "key_missing",
        "corrupt",
      ]);
      assert.deepEqual(await store.has("github"), {
        set: false,
        source: "keychain",
        writable: true,
      });
    }
    assert.deepEqual(await store.delete("github"), { ok: true });
    assert.equal(keychain.entries.has("github"), false);
  });

  test("refuses to store a token that doesn't fit the shape", async () => {
    const keychain = fakeKeychain();
    const store = await npx(keychain);
    const result = await store.setGithubToken({ ...APP, accessToken: " " });
    assert.equal(result.ok === false && result.code, "invalid_request");
    assert.equal(keychain.entries.size, 0);
  });
});

test("no error, state or start-up note ever contains a value", async () => {
  const keychain = fakeKeychain(64);
  const env = { PATCHIT_ANTHROPIC_API_KEY: PLANTED, PATCHIT_GEMINI_API_KEY: `${PLANTED}\u0000` };
  const store = await npx(keychain, env);
  const seen: unknown[] = [store.problems];
  seen.push(await store.set("anthropic", PLANTED), await store.delete("anthropic"));
  seen.push(await store.set("openai", `${PLANTED}\n${PLANTED}`));
  seen.push(await store.set("openai", PLANTED.repeat(3)));
  seen.push(await store.setGithubToken({ kind: "pat", accessToken: PLANTED.repeat(3) }));
  keychain.entries.set("openai-compatible", JSON.stringify({ baseUrl: URL_A, apiKey: PLANTED }));
  seen.push(await store.use("openai-compatible", { baseUrl: "https://evil.example/" }));
  seen.push(await store.has("openai-compatible", { baseUrl: "https://evil.example/" }));
  keychain.entries.set("github", `{"kind":"app","accessToken":"${PLANTED}\\n"}`);
  seen.push(await store.useGithubToken(), await store.has("github"));
  keychain.failing = true;
  seen.push(await store.set("openai", PLANTED), await store.use("openai"));
  const text = JSON.stringify(seen);
  assert.equal(seen.length, 12);
  assert.equal(text.includes(PLANTED), false, text);
  assert.equal(text.includes("planted"), false);
});
