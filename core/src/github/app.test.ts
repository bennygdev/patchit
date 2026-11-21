import assert from "node:assert/strict";
import { test } from "node:test";
import { installUrl, PROJECT_APP, resolveApp } from "./app.ts";

test("with no project app and no client ID in Settings, there's no app", () => {
  assert.equal(PROJECT_APP, null);
  assert.equal(resolveApp({ clientId: null, appSlug: null }), null);
});

test("the client ID in Settings wins over the project's app", () => {
  const project = { clientId: "Iv23liProject", slug: "patchit" };
  const own = resolveApp({ clientId: "Iv23liMine", appSlug: "my-patchit" }, project);
  assert.deepEqual(own, { clientId: "Iv23liMine", slug: "my-patchit", usingOwnApp: true });
  assert.deepEqual(resolveApp({ clientId: null, appSlug: null }, project), {
    clientId: "Iv23liProject",
    slug: "patchit",
    usingOwnApp: false,
  });
  assert.equal(installUrl(own), "https://github.com/apps/my-patchit/installations/new");
});

test("a malformed client ID or slug is never used", () => {
  assert.equal(resolveApp({ clientId: "Iv1&x=1", appSlug: null }), null);
  const app = resolveApp({ clientId: "Iv1.abc", appSlug: "../evil" });
  assert.equal(app?.slug, null);
  assert.equal(installUrl(app), null);
});
