import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeKeychain } from "../../test/fixtures/keys/fake-keychain.ts";
import { tempSecrets } from "../../test/fixtures/keys/temp-secrets.ts";
import type { SettableKeyName } from "../api/keys.ts";
import { openKeyStore } from "./store.ts";

const PLAIN: readonly SettableKeyName[] = ["anthropic", "openai", "gemini"];
const PLANTED = "sk-planted-0123456789abcdef";

describe("npx mode with a keychain", () => {
  test("set, has, use and delete each plain name", async () => {
    const keychain = fakeKeychain();
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    for (const name of PLAIN) {
      assert.deepEqual(await store.has(name), { set: false, source: null, writable: true });
      assert.deepEqual(await store.set(name, ` sk-${name}-test `), { ok: true });
      assert.equal(keychain.entries.get(name), `sk-${name}-test`);
      assert.deepEqual(await store.has(name), { set: true, source: "keychain", writable: true });
      assert.deepEqual(await store.use(name), {
        ok: true,
        value: `sk-${name}-test`,
        source: "keychain",
      });
      assert.deepEqual(await store.delete(name), { ok: true });
      assert.deepEqual(await store.has(name), { set: false, source: null, writable: true });
      const missing = await store.use(name);
      assert.equal(missing.ok === false && missing.code, "key_missing");
    }
  });

  test("refuses empty, too long, control characters and broken Unicode, storing nothing", async () => {
    const keychain = fakeKeychain();
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    const cases = [
      ["   ", "empty"],
      ["a".repeat(8193), "too_long"],
      ["sk-a\r\nsk-b", "control_character"],
      ["sk-\ud800", "malformed"],
    ] as const;
    for (const [value, reason] of cases) {
      const result = await store.set("anthropic", value);
      assert.deepEqual(result.ok === false && [result.code, result.reason], [
        "invalid_request",
        reason,
      ]);
    }
    assert.equal(keychain.entries.size, 0);
  });

  test("refuses a value over Windows Credential Manager's entry size, never cutting it", async () => {
    const keychain = fakeKeychain(1280);
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    assert.deepEqual(await store.set("openai", "a".repeat(1280)), { ok: true });
    const result = await store.set("openai", "b".repeat(1281));
    assert.equal(result.ok === false && result.reason, "too_large_for_keychain");
    assert.match(
      result.ok ? "" : result.message,
      /1,280 characters per entry\. Set PATCHIT_OPENAI/,
    );
    assert.equal(keychain.entries.get("openai"), "a".repeat(1280));
  });

  test("a locked or broken keychain is a typed result, and has says it can't be written", async () => {
    const keychain = fakeKeychain();
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    await store.set("gemini", PLANTED);
    keychain.failing = true;
    assert.deepEqual(await store.has("gemini"), { set: false, source: null, writable: false });
    for (const result of [
      await store.set("gemini", PLANTED),
      await store.use("gemini"),
      await store.delete("gemini"),
      await store.useGithubToken(),
    ]) {
      assert.equal(result.ok === false && result.code, "key_store_unavailable");
    }
  });
});

describe("npx mode without a keychain", () => {
  test("set fails with key_store_unavailable and names the env variable", async () => {
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain: null });
    const result = await store.set("anthropic", PLANTED);
    assert.deepEqual(result, {
      ok: false,
      code: "key_store_unavailable",
      reason: "no_keychain",
      message: "No keychain found. Set PATCHIT_ANTHROPIC_API_KEY instead.",
    });
    assert.deepEqual(await store.has("anthropic"), { set: false, source: null, writable: false });
    assert.deepEqual(await store.delete("anthropic"), { ok: true });
  });
});

describe("keys managed outside patchit", () => {
  test("env and secret files win over the keychain and can't be set or deleted", async () => {
    const secrets = await tempSecrets();
    try {
      await secrets.write("patchit_openai_api_key", "sk-from-file\n");
      const keychain = fakeKeychain();
      keychain.entries.set("anthropic", "sk-from-keychain");
      keychain.entries.set("openai", "sk-from-keychain");
      const store = await openKeyStore({
        mode: "npx",
        env: { PATCHIT_ANTHROPIC_API_KEY: "sk-from-env" },
        secretsDir: secrets.dir,
        keychain,
      });
      assert.deepEqual(await store.has("anthropic"), { set: true, source: "env", writable: false });
      assert.deepEqual(await store.has("openai"), {
        set: true,
        source: "secret_file",
        writable: false,
      });
      assert.deepEqual(await store.use("anthropic"), {
        ok: true,
        value: "sk-from-env",
        source: "env",
      });
      assert.deepEqual(await store.use("openai"), {
        ok: true,
        value: "sk-from-file",
        source: "secret_file",
      });
      for (const result of [
        await store.delete("anthropic"),
        await store.delete("openai"),
        await store.set("anthropic", "sk-new"),
      ]) {
        assert.equal(result.ok === false && result.code, "key_managed_externally");
      }
      assert.equal(keychain.entries.get("anthropic"), "sk-from-keychain");
    } finally {
      await secrets.cleanup();
    }
  });
});

describe("Docker mode", () => {
  test("keeps keys in memory and never touches a keychain it was given", async () => {
    const keychain = fakeKeychain();
    keychain.entries.set("anthropic", "sk-from-keychain");
    const store = await openKeyStore({ mode: "docker", env: {}, secretsDir: null, keychain });
    assert.deepEqual(await store.has("anthropic"), { set: false, source: null, writable: true });
    assert.deepEqual(await store.set("anthropic", "sk-in-memory"), { ok: true });
    assert.deepEqual(await store.has("anthropic"), { set: true, source: "memory", writable: true });
    assert.deepEqual(await store.use("anthropic"), {
      ok: true,
      value: "sk-in-memory",
      source: "memory",
    });
    assert.equal(keychain.entries.get("anthropic"), "sk-from-keychain");
    assert.deepEqual(await store.delete("anthropic"), { ok: true });
    assert.deepEqual(await store.has("anthropic"), { set: false, source: null, writable: true });
  });

  test("a fresh store starts empty, as after a container restart", async () => {
    const first = await openKeyStore({ mode: "docker", env: {}, secretsDir: null, keychain: null });
    await first.set("gemini", "sk-gemini");
    const second = await openKeyStore({
      mode: "docker",
      env: {},
      secretsDir: null,
      keychain: null,
    });
    assert.equal((await second.has("gemini")).set, false);
  });
});
