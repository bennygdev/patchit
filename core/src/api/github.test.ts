import assert from "node:assert/strict";
import { test } from "node:test";
import { ids } from "../../test/fixtures/api.ts";
import {
  deviceFlowStart,
  deviceFlowStatus,
  githubReposResponse,
  githubStatus,
  patRequest,
} from "./github.ts";

const start = {
  flowId: ids.scan,
  userCode: "WDJB-MJHT",
  verificationUri: "https://github.com/login/device",
  expiresAt: "2026-11-21T08:15:00Z",
  intervalSeconds: 5,
};

test("a device flow start parses, and refuses unknown fields", () => {
  assert.equal(deviceFlowStart.safeParse(start).success, true);
  assert.equal(deviceFlowStart.safeParse({ ...start, deviceCode: "x" }).success, false);
});

test("the user code is 8 characters with a hyphen", () => {
  assert.equal(deviceFlowStart.safeParse({ ...start, userCode: "WDJBMJHT" }).success, false);
  assert.equal(deviceFlowStart.safeParse({ ...start, userCode: "WDJB-MJH" }).success, false);
});

test("device states are the contract's six", () => {
  const status = { state: "denied", expiresAt: start.expiresAt, login: null, error: null };
  assert.equal(deviceFlowStatus.safeParse(status).success, true);
  assert.equal(deviceFlowStatus.safeParse({ ...status, state: "waiting" }).success, false);
});

test("the connection status never carries a token", () => {
  const status = {
    connected: true,
    method: "app",
    login: "sam-lee",
    accessExpiresAt: "2026-11-21T16:00:00Z",
    refreshExpiresAt: "2027-05-21T08:00:00Z",
    installUrl: "https://github.com/apps/patchit/installations/new",
    revokeUrl: "https://github.com/settings/apps/authorizations",
  };
  assert.equal(githubStatus.safeParse(status).success, true);
  assert.equal(githubStatus.safeParse({ ...status, accessToken: "ghu_x" }).success, false);
});

test("repositories parse", () => {
  const body = {
    installations: [
      {
        id: 101,
        account: { login: "harbour-labs", type: "Organization" },
        repositorySelection: "selected",
        manageUrl: "https://github.com/organizations/harbour-labs/settings/installations/101",
      },
    ],
    repos: [
      {
        owner: "harbour-labs",
        name: "checkout",
        fullName: "harbour-labs/checkout",
        private: true,
        defaultBranch: "main",
        installationId: 101,
        repoId: ids.repo,
      },
    ],
    truncated: false,
    skipped: 0,
  };
  assert.equal(githubReposResponse.safeParse(body).success, true);
});

test("a PAT is trimmed and has no control characters", () => {
  const parsed = patRequest.safeParse({ token: "  github_pat_abc  " });
  assert.equal(parsed.success && parsed.data.token, "github_pat_abc");
  assert.equal(patRequest.safeParse({ token: "abc\ndef" }).success, false);
  assert.equal(patRequest.safeParse({ token: "   " }).success, false);
});
