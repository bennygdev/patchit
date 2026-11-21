import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fakeSecret } from "../../test/fixtures/secrets.ts";
import {
  explanationExample,
  githubRepo,
  ids,
  scanExample,
  triageExample,
} from "../../test/fixtures/store/examples.ts";
import { withStore } from "../../test/fixtures/store/temp.ts";

// Shapes of the keys and tokens patchit handles (DESIGN.md §11.1); none may reach a file
const KEY_SHAPES = [/sk-ant-/, /\bsk-[A-Za-z0-9]/, /gh[pousr]_[A-Za-z0-9]/, /github_pat_/, /AIza/];
const SENTINEL = fakeSecret("sk-ant", "-api03-SENTINELKEYVALUE");

async function allFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
}

test("no file in the data folder holds a key or token", async () => {
  await withStore(async (store, root) => {
    await store.settings.load();
    await store.settings.update((s) => ({
      ...s,
      ai: { ...s.ai, provider: "anthropic", model: "claude-haiku-5-5" },
      github: { ...s.github, login: "octo-user" },
    }));
    assert.ok((await store.repos.put(githubRepo())).ok);
    assert.ok((await store.scans.put(scanExample())).ok);
    assert.ok((await store.triage.put(ids.repo, triageExample)).ok);
    assert.ok((await store.explanations.putUnit(ids.repo, ids.unit, explanationExample)).ok);
    const files = await allFiles(root);
    assert.ok(files.length >= 6);
    for (const file of files) {
      const text = await readFile(file, "utf8");
      for (const shape of KEY_SHAPES) assert.doesNotMatch(text, shape, file);
    }
  });
});

test("every file's schema is strict, so a key can't ride along in an extra field", async () => {
  await withStore(async (store) => {
    const { settings } = await store.settings.load();
    await assert.rejects(
      store.settings.update(() => ({ ...settings, apiKey: SENTINEL }) as typeof settings),
      (err: Error) => !err.message.includes(SENTINEL),
    );
    await assert.rejects(
      store.settings.update(
        () => ({ ...settings, github: { ...settings.github, token: SENTINEL } }) as typeof settings,
      ),
    );
    await assert.rejects(store.repos.put({ ...githubRepo(), token: SENTINEL } as never));
    assert.ok((await store.repos.put(githubRepo())).ok);
    await assert.rejects(store.scans.put({ ...scanExample(), githubToken: SENTINEL } as never));
    await assert.rejects(
      store.explanations.putUnit(ids.repo, ids.unit, {
        ...explanationExample,
        apiKey: SENTINEL,
      } as never),
    );
  });
});
