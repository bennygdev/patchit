import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { fakeKeychain } from "../../test/fixtures/keys/fake-keychain.ts";
import { COMPATIBLE_BASE_URL_VAR } from "./names.ts";
import { openKeyStore } from "./store.ts";

const DOCKER_URL = "http://host.docker.internal:8000/v1/";
const binding = { baseUrl: DOCKER_URL };

// DESIGN.md §10.1: host.docker.internal is fine in Docker, refused anywhere else
describe("the run mode reaches the compatible address checks", () => {
  test("Docker keeps a key set for host.docker.internal; npx refuses it", async () => {
    const docker = await openKeyStore({
      mode: "docker",
      env: {},
      secretsDir: null,
      keychain: null,
    });
    assert.deepEqual(await docker.set("openai-compatible", "sk-local", binding), { ok: true });
    assert.deepEqual(await docker.use("openai-compatible", binding), {
      ok: true,
      value: "sk-local",
      source: "memory",
    });
    assert.equal((await docker.has("openai-compatible", binding)).set, true);

    const keychain = fakeKeychain();
    const npx = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    const refused = await npx.set("openai-compatible", "sk-local", binding);
    assert.equal(refused.ok === false && refused.code, "provider_not_configured");
    assert.equal(keychain.entries.size, 0);
  });

  test("an npx keychain entry naming host.docker.internal is unusable", async () => {
    const keychain = fakeKeychain();
    keychain.entries.set("openai-compatible", JSON.stringify({ ...binding, apiKey: "sk-x" }));
    const npx = await openKeyStore({ mode: "npx", env: {}, secretsDir: null, keychain });
    const used = await npx.use("openai-compatible", binding);
    assert.equal(used.ok === false && used.reason, "corrupt");
  });

  test("the address variable may name host.docker.internal only in Docker", async () => {
    const env = {
      [COMPATIBLE_BASE_URL_VAR]: DOCKER_URL,
      PATCHIT_OPENAI_COMPATIBLE_API_KEY: "sk-e",
    };
    const docker = await openKeyStore({ mode: "docker", env, secretsDir: null, keychain: null });
    assert.equal(docker.compatibleBaseUrl, DOCKER_URL);
    assert.deepEqual(await docker.use("openai-compatible", binding), {
      ok: true,
      value: "sk-e",
      source: "env",
    });
    const npx = await openKeyStore({ mode: "npx", env, secretsDir: null, keychain: null });
    assert.equal(npx.compatibleBaseUrl, null);
    assert.ok(npx.problems.some((p) => p.includes(COMPATIBLE_BASE_URL_VAR)));
  });
});
