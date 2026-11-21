import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import {
  deviceFlowStart,
  deviceFlowStatus,
  githubReposResponse,
  githubStatus,
  patResponse,
} from "@patchit/core/api/github";
import { CLASSIC_TOKEN_WARNING } from "@patchit/core/github/pat";
import { LOGIN, USER_CODE } from "../../test/fixtures/api/github.ts";
import { type Api, openApi } from "../../test/fixtures/api/harness.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const OWN_APP = { github: { clientId: "Iv23liFakeClient01", appSlug: "my-scanner" } };

async function status() {
  return githubStatus.parse(await (await api.call("GET", "/api/github")).json());
}

describe("GitHub", () => {
  test("with no app set up, the device flow is unavailable and the status says so", async () => {
    api = await openApi();
    const start = await api.call("POST", "/api/github/device", {});
    assert.equal(start.status, 503);
    assert.equal(await errorCode(start), "github_app_not_configured");
    assert.deepEqual(await status(), {
      connected: false,
      method: null,
      login: null,
      accessExpiresAt: null,
      refreshExpiresAt: null,
      installUrl: null,
      revokeUrl: "https://github.com/settings/apps/authorizations",
    });
    assert.equal(
      await errorCode(await api.call("GET", "/api/github/repos")),
      "github_not_connected",
    );
  });

  test("the device flow: start, poll to connected, list the installation's repositories", async () => {
    api = await openApi();
    await api.call("PATCH", "/api/settings", OWN_APP);
    const start = await api.call("POST", "/api/github/device", {});
    assert.equal(start.status, 201);
    const flow = deviceFlowStart.parse(await start.json());
    assert.equal(flow.userCode, USER_CODE);
    await api.s.github.flows.settled(flow.flowId);
    const polled = deviceFlowStatus.parse(
      await (await api.call("GET", `/api/github/device/${flow.flowId}`)).json(),
    );
    assert.deepEqual([polled.state, polled.login, polled.error], ["connected", LOGIN, null]);
    const now = await status();
    assert.deepEqual([now.connected, now.method, now.login], [true, "app", LOGIN]);
    assert.equal(now.installUrl, "https://github.com/apps/my-scanner/installations/new");
    const repos = githubReposResponse.parse(
      await (await api.call("GET", "/api/github/repos")).json(),
    );
    assert.deepEqual(
      repos.repos.map((r) => [r.fullName, r.installationId, r.repoId]),
      [["harbour-labs/checkout", 4242, null]],
    );
    assert.equal(repos.installations[0]?.repositorySelection, "selected");
    assert.equal((await api.call("DELETE", "/api/github")).status, 204);
    assert.equal((await status()).connected, false);
  });

  test("a denied or cancelled flow, and an unknown flow", async () => {
    api = await openApi();
    await api.call("PATCH", "/api/settings", OWN_APP);
    api.github.pollAnswer = "denied";
    const denied = deviceFlowStart.parse(
      await (await api.call("POST", "/api/github/device", {})).json(),
    );
    await api.s.github.flows.settled(denied.flowId);
    const seen = deviceFlowStatus.parse(
      await (await api.call("GET", `/api/github/device/${denied.flowId}`)).json(),
    );
    assert.equal(seen.state, "denied");
    api.github.pollAnswer = "pending";
    const waiting = deviceFlowStart.parse(
      await (await api.call("POST", "/api/github/device", {})).json(),
    );
    assert.equal((await api.call("DELETE", `/api/github/device/${waiting.flowId}`)).status, 204);
    const cancelled = deviceFlowStatus.parse(
      await (await api.call("GET", `/api/github/device/${waiting.flowId}`)).json(),
    );
    assert.equal(cancelled.state, "cancelled");
    const unknown = "0d1f5a37-2b8e-4c61-9f0a-7e3b2c1d4a55";
    assert.equal(
      await errorCode(await api.call("GET", `/api/github/device/${unknown}`)),
      "not_found",
    );
    assert.equal(
      await errorCode(await api.call("DELETE", `/api/github/device/${unknown}`)),
      "not_found",
    );
  });

  test("a PAT: fine-grained connects plainly, a classic one with a warning, a bad one is 502", async () => {
    api = await openApi();
    const fine = await api.call("POST", "/api/github/pat", {
      token: `github_pat_${"x".repeat(40)}`,
    });
    assert.deepEqual(patResponse.parse(await fine.json()), { login: LOGIN, warning: null });
    for (const prefix of ["ghp_", "gho_"]) {
      const classic = await api.call("POST", "/api/github/pat", {
        token: `${prefix}${"y".repeat(36)}`,
      });
      assert.deepEqual(patResponse.parse(await classic.json()), {
        login: LOGIN,
        warning: CLASSIC_TOKEN_WARNING,
      });
    }
    const now = await status();
    assert.deepEqual([now.connected, now.method, now.login], [true, "pat", LOGIN]);
    const repos = githubReposResponse.parse(
      await (await api.call("GET", "/api/github/repos")).json(),
    );
    assert.deepEqual(
      repos.repos.map((r) => [r.fullName, r.installationId]),
      [["harbour-labs/checkout", null]],
    );
    const bad = await api.call("POST", "/api/github/pat", { token: `ghp_bad${"z".repeat(33)}` });
    assert.equal(bad.status, 502);
    assert.equal(await errorCode(bad), "invalid_token");
    const notToken = await api.call("POST", "/api/github/pat", { token: "not a token" });
    assert.equal(await errorCode(notToken), "invalid_token");
  });

  test("a token from PATCHIT_GITHUB_TOKEN connects, and can't be removed here", async () => {
    api = await openApi({ env: { PATCHIT_GITHUB_TOKEN: `github_pat_${"e".repeat(40)}` } });
    const now = await status();
    assert.deepEqual([now.connected, now.method], [true, "pat"]);
    const out = await api.call("DELETE", "/api/github");
    assert.equal(out.status, 409);
    assert.equal(await errorCode(out), "key_managed_externally");
  });

  test("with nowhere to keep a token, the PAT and the device flow are refused first", async () => {
    api = await openApi({ noKeychain: true });
    await api.call("PATCH", "/api/settings", OWN_APP);
    const pat = await api.call("POST", "/api/github/pat", {
      token: `github_pat_${"x".repeat(40)}`,
    });
    assert.equal(pat.status, 503);
    assert.equal(await errorCode(pat), "key_store_unavailable");
    const start = await api.call("POST", "/api/github/device", {});
    assert.equal(await errorCode(start), "key_store_unavailable");
    assert.equal(api.github.requests.length, 0);
  });
});
