import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { keysResponse } from "@patchit/core/api/keys";
import { settings as settingsSchema } from "@patchit/core/api/settings";
import { type Api, openApi } from "../../test/fixtures/api/harness.ts";
import { credentialUrl, fakeSecret } from "../../test/fixtures/secrets.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const KEY = fakeSecret("sk-ant", "-api03-planted-value-0123456789");

async function settings() {
  return settingsSchema.parse(await (await api.call("GET", "/api/settings")).json());
}

describe("keys", () => {
  test("set, has and delete; never a value back; GitHub can't be set here", async () => {
    api = await openApi();
    const before = keysResponse.parse(await (await api.call("GET", "/api/keys")).json());
    assert.deepEqual(
      before.keys.map((k) => [k.name, k.set, k.source, k.writable]),
      [
        ["anthropic", false, null, true],
        ["openai", false, null, true],
        ["gemini", false, null, true],
        ["openai-compatible", false, null, true],
        ["github", false, null, true],
      ],
    );
    const put = await api.call("PUT", "/api/keys/anthropic", { value: `  ${KEY}  ` });
    assert.equal(put.status, 204);
    assert.equal(await put.text(), "");
    assert.equal(api.keychain.entries.get("anthropic"), KEY);
    const after = await (await api.call("GET", "/api/keys")).text();
    assert.ok(!after.includes(KEY));
    assert.deepEqual(
      keysResponse.parse(JSON.parse(after)).keys.find((k) => k.name === "anthropic"),
      { name: "anthropic", set: true, source: "keychain", writable: true },
    );
    const github = await api.call("PUT", "/api/keys/github", { value: "ghp_x" });
    assert.equal(await errorCode(github), "invalid_request");
    const control = await api.call("PUT", "/api/keys/openai", {
      value: `a${String.fromCodePoint(7)}b`,
    });
    assert.equal(await errorCode(control), "invalid_request");
    assert.equal((await api.call("DELETE", "/api/keys/anthropic")).status, 204);
    assert.equal(api.keychain.entries.has("anthropic"), false);
  });

  test("the compatible key needs its address; env keys can't be changed here", async () => {
    api = await openApi({
      env: { PATCHIT_OPENAI_API_KEY: fakeSecret("sk-env", "-planted-000111") },
    });
    const noUrl = await api.call("PUT", "/api/keys/openai-compatible", { value: "sk-c" });
    assert.equal(await errorCode(noUrl), "provider_not_configured");
    await api.call("PATCH", "/api/settings", { ai: { provider: "openai-compatible" } });
    await api.call("PATCH", "/api/settings", { ai: { baseUrl: "https://llm.example.com/v1/" } });
    assert.equal(
      (await api.call("PUT", "/api/keys/openai-compatible", { value: "sk-c" })).status,
      204,
    );
    const env = await api.call("DELETE", "/api/keys/openai");
    assert.equal(env.status, 409);
    assert.equal(await errorCode(env), "key_managed_externally");
    const keys = keysResponse.parse(await (await api.call("GET", "/api/keys")).json());
    assert.deepEqual(
      keys.keys.find((k) => k.name === "openai"),
      { name: "openai", set: true, source: "env", writable: false },
    );
    // A changed address makes the stored key unusable (DESIGN.md §10.1)
    await api.call("PATCH", "/api/settings", { ai: { baseUrl: "https://other.example.com/v1/" } });
    const moved = keysResponse.parse(await (await api.call("GET", "/api/keys")).json());
    assert.equal(moved.keys.find((k) => k.name === "openai-compatible")?.set, false);
  });

  test("Docker keeps keys in memory", async () => {
    api = await openApi({ mode: "docker" });
    assert.equal((await api.call("PUT", "/api/keys/gemini", { value: KEY })).status, 204);
    const keys = keysResponse.parse(await (await api.call("GET", "/api/keys")).json());
    assert.equal(keys.keys.find((k) => k.name === "gemini")?.source, "memory");
  });
});

describe("settings", () => {
  test("defaults, a deep partial PATCH, and a new provider's suggested model", async () => {
    api = await openApi();
    const first = await settings();
    assert.deepEqual(
      [first.osv.mode, first.ai.provider, first.ai.autoExplain, first.daily.enabled],
      ["online", null, true, true],
    );
    const res = await api.call("PATCH", "/api/settings", {
      osv: { mode: "offline" },
      ai: { provider: "ollama" },
    });
    const patched = settingsSchema.parse(await res.json());
    assert.equal(patched.osv.mode, "offline");
    assert.deepEqual(
      [patched.ai.provider, patched.ai.model, patched.ai.baseUrl],
      ["ollama", "qwen3.5:9b", "http://127.0.0.1:11434/v1/"],
    );
    assert.equal(patched.ai.maxUnitsPerScan, 50);
    const anthropic = settingsSchema.parse(
      await (await api.call("PATCH", "/api/settings", { ai: { provider: "anthropic" } })).json(),
    );
    assert.deepEqual([anthropic.ai.model, anthropic.ai.baseUrl], ["claude-haiku-5-5", null]);
    assert.deepEqual(await settings(), anthropic);
  });

  test("refuses read-only fields, unknown fields and bad addresses", async () => {
    api = await openApi();
    for (const body of [
      { github: { login: "someone" } },
      { github: { usingOwnApp: true } },
      { ai: { consents: [] } },
      { extra: true },
      { ai: { maxUnitsPerScan: 1001 } },
    ]) {
      const res = await api.call("PATCH", "/api/settings", body);
      assert.equal(await errorCode(res), "invalid_request", JSON.stringify(body));
    }
    await api.call("PATCH", "/api/settings", { ai: { provider: "ollama" } });
    for (const baseUrl of [
      "http://192.168.1.5:11434/v1/",
      "http://host.docker.internal:11434/v1/",
      credentialUrl("https", "user", "pw", "example.com/v1/"),
    ]) {
      const res = await api.call("PATCH", "/api/settings", { ai: { baseUrl } });
      assert.equal(await errorCode(res), "invalid_request", baseUrl);
    }
    await api.call("PATCH", "/api/settings", { ai: { provider: "anthropic" } });
    const fixed = await api.call("PATCH", "/api/settings", {
      ai: { baseUrl: "https://api.example.com/" },
    });
    assert.equal(await errorCode(fixed), "invalid_request");
  });

  test("Docker may use host.docker.internal for Ollama", async () => {
    api = await openApi({ mode: "docker" });
    const res = await api.call("PATCH", "/api/settings", {
      ai: { provider: "ollama", baseUrl: "http://host.docker.internal:11434/v1/" },
    });
    assert.equal(res.status, 200);
    assert.equal(
      settingsSchema.parse(await res.json()).ai.baseUrl,
      "http://host.docker.internal:11434/v1/",
    );
  });

  test("while the address variable is set, it is the compatible provider's address", async () => {
    const fixed = "https://llm.example.com/v1/";
    api = await openApi({ env: { PATCHIT_OPENAI_COMPATIBLE_BASE_URL: fixed } });
    const res = await api.call("PATCH", "/api/settings", { ai: { provider: "openai-compatible" } });
    assert.equal(settingsSchema.parse(await res.json()).ai.baseUrl, fixed);
    const change = await api.call("PATCH", "/api/settings", {
      ai: { baseUrl: "https://other.example.com/v1/" },
    });
    assert.equal(await errorCode(change), "key_managed_externally");
  });

  test("a new GitHub client ID marks the own app and signs an app sign-in out", async () => {
    api = await openApi();
    const res = await api.call("PATCH", "/api/settings", {
      github: { clientId: "Iv23liFakeClient01", appSlug: "my-scanner" },
    });
    const patched = settingsSchema.parse(await res.json());
    assert.deepEqual(patched.github, {
      clientId: "Iv23liFakeClient01",
      appSlug: "my-scanner",
      usingOwnApp: true,
      login: null,
    });
    const start = await api.call("POST", "/api/github/device", {});
    const { flowId } = (await start.json()) as { flowId: string };
    await api.s.github.flows.settled(flowId);
    assert.equal((await api.s.github.auth.connection()).method, "app");
    await api.call("PATCH", "/api/settings", { github: { clientId: "Iv23liOtherClient2" } });
    assert.equal((await api.s.github.auth.connection()).connected, false);
    assert.equal((await settings()).github.login, null);
  });
});
