import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { type TempSecrets, tempSecrets } from "../../test/fixtures/keys/temp-secrets.ts";
import { readManagedKeys } from "./managed.ts";

const PLANTED = "sk-planted-value-0123456789";

let secrets: TempSecrets;
beforeEach(async () => {
  secrets = await tempSecrets();
});
afterEach(() => secrets.cleanup());

test("reads PATCHIT_* variables and never the bare provider names", async () => {
  const managed = await readManagedKeys({
    env: {
      PATCHIT_ANTHROPIC_API_KEY: " sk-ant-test \n",
      ANTHROPIC_API_KEY: PLANTED,
      OPENAI_API_KEY: PLANTED,
      GITHUB_TOKEN: PLANTED,
      GH_TOKEN: PLANTED,
    },
    secretsDir: null,
  });
  assert.deepEqual([...managed.keys], [["anthropic", { source: "env", value: "sk-ant-test" }]]);
  assert.deepEqual(managed.problems, []);
});

test("an env variable wins over the secret file, which is used when the variable is empty", async () => {
  await secrets.write("patchit_openai_api_key", "from-file-openai\n");
  await secrets.write("patchit_gemini_api_key", "from-file-gemini\n");
  const managed = await readManagedKeys({
    env: { PATCHIT_OPENAI_API_KEY: "from-env-openai", PATCHIT_GEMINI_API_KEY: "" },
    secretsDir: secrets.dir,
  });
  assert.deepEqual(managed.keys.get("openai"), { source: "env", value: "from-env-openai" });
  assert.deepEqual(managed.keys.get("gemini"), {
    source: "secret_file",
    value: "from-file-gemini",
  });
  assert.equal(managed.keys.has("anthropic"), false);
});

test("a bad env value is ignored with a note that names the variable, not the value", async () => {
  await secrets.write("patchit_github_token", "ghp_from_file");
  const managed = await readManagedKeys({
    env: { PATCHIT_GITHUB_TOKEN: `${PLANTED}\n${PLANTED}` },
    secretsDir: secrets.dir,
  });
  assert.deepEqual(managed.keys.get("github"), { source: "secret_file", value: "ghp_from_file" });
  assert.equal(managed.problems.length, 1);
  assert.match(managed.problems[0] ?? "", /^PATCHIT_GITHUB_TOKEN was ignored: .*control/);
  assert.doesNotMatch(managed.problems.join("\n"), new RegExp(PLANTED));
});

test("refuses secret files that are folders, 16 KiB or more, or not UTF-8", async () => {
  await mkdir(join(secrets.dir, "patchit_anthropic_api_key"));
  await secrets.write("patchit_openai_api_key", "a".repeat(16 * 1024));
  await secrets.write("patchit_gemini_api_key", new Uint8Array([0x73, 0x6b, 0xff, 0xfe]));
  await secrets.write("patchit_github_token", `${"a".repeat(16 * 1024 - 1)}`);
  const managed = await readManagedKeys({ env: {}, secretsDir: secrets.dir });
  assert.equal(managed.keys.size, 0);
  const text = managed.problems.join("\n");
  assert.match(text, /patchit_anthropic_api_key was ignored: it isn't a regular file/);
  assert.match(text, /patchit_openai_api_key was ignored: it's 16 KiB or larger/);
  assert.match(text, /patchit_gemini_api_key was ignored: it isn't UTF-8 text/);
  // Under 16 KiB is read, then refused by the value rules for being over 8,192 characters
  assert.match(text, /patchit_github_token was ignored: it's longer than 8,192/);
});

test("refuses a secret file that is a symbolic link", async (t) => {
  const target = await secrets.write("elsewhere", "sk-linked");
  try {
    await symlink(target, join(secrets.dir, "patchit_anthropic_api_key"), "file");
  } catch {
    t.skip("this account can't create symbolic links");
    return;
  }
  const managed = await readManagedKeys({ env: {}, secretsDir: secrets.dir });
  assert.equal(managed.keys.size, 0);
  assert.match(managed.problems.join("\n"), /it isn't a regular file/);
});

test("missing secret files and a missing folder are not problems", async () => {
  const managed = await readManagedKeys({ env: {}, secretsDir: join(secrets.dir, "none") });
  assert.deepEqual([managed.keys.size, managed.problems], [0, []]);
});

test("the compatible key from outside needs PATCHIT_OPENAI_COMPATIBLE_BASE_URL", async () => {
  const without = await readManagedKeys({
    env: { PATCHIT_OPENAI_COMPATIBLE_API_KEY: "sk-compat" },
    secretsDir: null,
  });
  assert.equal(without.compatibleBaseUrl, null);
  assert.match(without.problems.join("\n"), /used only with PATCHIT_OPENAI_COMPATIBLE_BASE_URL/);

  const bad = await readManagedKeys({
    env: { PATCHIT_OPENAI_COMPATIBLE_BASE_URL: "http://example.com/v1/" },
    secretsDir: null,
  });
  assert.equal(bad.compatibleBaseUrl, null);
  assert.match(bad.problems.join("\n"), /^PATCHIT_OPENAI_COMPATIBLE_BASE_URL was ignored: Use an/);

  const good = await readManagedKeys({
    env: { PATCHIT_OPENAI_COMPATIBLE_BASE_URL: " https://llm.example.com/v1/ " },
    secretsDir: null,
  });
  assert.equal(good.compatibleBaseUrl, "https://llm.example.com/v1/");
});
