import assert from "node:assert/strict";
import { test } from "node:test";
import { appInfo } from "@patchit/core/api/app";
import { appInfoRoute } from "./app-info.ts";
import { testApp } from "./test-app.ts";

test("GET /api/app answers the shared schema, with /src as the only root in Docker", async () => {
  for (const mode of ["npx", "docker"] as const) {
    const route = appInfoRoute({
      version: "0.1.0",
      mode,
      platform: "linux",
      features: async () => ({ githubApp: false, keychain: mode === "npx", history: true }),
    });
    const t = await testApp({ routes: [route] });
    const cookie = await t.login();
    const res = await t.call("/api/app", { headers: { cookie } });
    const info = appInfo.parse(await res.json());
    assert.equal(info.mode, mode);
    assert.deepEqual(info.localRoots, mode === "docker" ? ["/src"] : null);
  }
});
