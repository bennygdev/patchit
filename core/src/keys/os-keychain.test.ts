import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { keyName } from "../api/common.ts";
import { CRED_MAX_CREDENTIAL_BLOB_SIZE, keychainLimit, openOsKeychain } from "./os-keychain.ts";
import { openKeyStore } from "./store.ts";

const REAL = process.env.PATCHIT_TEST_OS_KEYCHAIN === "1" && process.platform === "win32";

test("only Windows has a small entry limit, half the blob size in UTF-16 code units", () => {
  assert.equal(CRED_MAX_CREDENTIAL_BLOB_SIZE, 2560);
  assert.equal(keychainLimit("win32"), 1280);
  assert.equal(keychainLimit("darwin"), null);
  assert.equal(keychainLimit("linux"), null);
});

// Lists only whether the test service is present, so other credentials never reach the output
function credentialListed(service: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const child = spawn("cmdkey", ["/list"], { shell: false, windowsHide: true });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", () => resolve(output.toLowerCase().includes(service)));
  });
}

test("a real Credential Manager round trip under a throwaway service name", {
  skip: REAL ? false : "set PATCHIT_TEST_OS_KEYCHAIN=1 on Windows to run",
}, async () => {
  const { AsyncEntry } = await import("@napi-rs/keyring");
  const service = `patchit-keys-test-${randomBytes(6).toString("hex")}`;
  const accounts = [...keyName.options, "probe"];
  try {
    const keychain = await openOsKeychain({ service, platform: "win32" });
    assert.ok(keychain !== null);
    const store = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    const dummy = `dummy-not-a-key-${randomBytes(8).toString("hex")}`;

    assert.deepEqual(await store.set("anthropic", dummy), { ok: true });
    assert.equal(await credentialListed(service), true);
    assert.deepEqual(await store.use("anthropic"), { ok: true, value: dummy, source: "keychain" });
    assert.deepEqual(await store.has("anthropic"), {
      set: true,
      source: "keychain",
      writable: true,
    });

    assert.deepEqual(await store.set("openai", "a".repeat(1280)), { ok: true });
    assert.deepEqual(await store.use("openai"), {
      ok: true,
      value: "a".repeat(1280),
      source: "keychain",
    });
    const tooLong = await store.set("openai", "b".repeat(1281));
    assert.equal(tooLong.ok === false && tooLong.reason, "too_large_for_keychain");

    // 1,281 ASCII characters fit 2,560 bytes as UTF-8, so a refusal proves UTF-16 storage
    const probe = new AsyncEntry(service, "probe");
    await assert.rejects(probe.setPassword("c".repeat(1281)));
    await probe.setPassword("c".repeat(1280));
    assert.equal(await probe.getPassword(), "c".repeat(1280));
    await probe.setSecret(new Uint8Array(CRED_MAX_CREDENTIAL_BLOB_SIZE));
    await assert.rejects(probe.setSecret(new Uint8Array(CRED_MAX_CREDENTIAL_BLOB_SIZE + 1)));

    for (const name of ["anthropic", "openai"] as const) {
      assert.deepEqual(await store.delete(name), { ok: true });
      assert.deepEqual(await store.has(name), { set: false, source: null, writable: true });
    }
    assert.equal(await probe.deletePassword(), true);
    assert.equal(await credentialListed(service), false);
  } finally {
    for (const account of accounts) {
      await new AsyncEntry(service, account).deletePassword().catch(() => false);
    }
  }
  assert.equal(await credentialListed(service), false);
});
