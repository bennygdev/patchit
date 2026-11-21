import { z } from "zod";
import { httpsUrl, isoTime, uuid } from "./common.ts";
import { apiErrorBody } from "./errors.ts";
import { githubOwner, githubRepoName, gitRef } from "./repos.ts";

export const MAX_GITHUB_REPOS = 1000;

export const githubLogin = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/);

// GET /api/github
export const githubStatus = z.strictObject({
  connected: z.boolean(),
  method: z.enum(["app", "pat"]).nullable(),
  login: githubLogin.nullable(),
  accessExpiresAt: isoTime.nullable(),
  refreshExpiresAt: isoTime.nullable(),
  installUrl: httpsUrl.nullable(),
  revokeUrl: httpsUrl,
});
export type GithubStatus = z.infer<typeof githubStatus>;

// POST /api/github/device answers 201 with the code to show (DESIGN.md §11.4)
export const deviceFlowStart = z.strictObject({
  flowId: uuid,
  userCode: z.string().regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/),
  verificationUri: httpsUrl,
  expiresAt: isoTime,
  intervalSeconds: z.int().min(1).max(600),
});
export type DeviceFlowStart = z.infer<typeof deviceFlowStart>;

export const deviceFlowState = z.enum([
  "pending",
  "connected",
  "expired",
  "denied",
  "cancelled",
  "failed",
]);
export type DeviceFlowState = z.infer<typeof deviceFlowState>;

// GET /api/github/device/:flowId
export const deviceFlowStatus = z.strictObject({
  state: deviceFlowState,
  expiresAt: isoTime,
  login: githubLogin.nullable(),
  error: apiErrorBody.nullable(),
});
export type DeviceFlowStatus = z.infer<typeof deviceFlowStatus>;

// POST /api/github/pat: the token is checked like any key value (DESIGN.md §11.3)
export const patRequest = z.strictObject({
  token: z
    .string()
    .trim()
    .min(1)
    .max(8192)
    .regex(/^[^\p{Cc}]+$/u),
});
export type PatRequest = z.infer<typeof patRequest>;

// A classic token (ghp_) works but can reach every repository; the warning says to replace it
export const patResponse = z.strictObject({
  login: githubLogin,
  warning: z.string().min(1).max(500).nullable(),
});
export type PatResponse = z.infer<typeof patResponse>;

export const githubInstallation = z.strictObject({
  id: z.int().positive(),
  account: z.strictObject({
    login: githubLogin,
    type: z.enum(["User", "Organization"]),
  }),
  repositorySelection: z.enum(["all", "selected"]),
  manageUrl: httpsUrl,
});
export type GithubInstallation = z.infer<typeof githubInstallation>;

export const githubRepo = z.strictObject({
  owner: githubOwner,
  name: githubRepoName,
  fullName: z.string().min(3).max(140),
  private: z.boolean(),
  defaultBranch: gitRef,
  installationId: z.int().positive().nullable(),
  repoId: uuid.nullable(),
});
export type GithubRepo = z.infer<typeof githubRepo>;

// GET /api/github/repos
export const githubReposResponse = z.strictObject({
  installations: z.array(githubInstallation),
  repos: z.array(githubRepo).max(MAX_GITHUB_REPOS),
  truncated: z.boolean(),
  // Entries GitHub sent that failed the checks above, so they were left out
  skipped: z.int().min(0),
});
export type GithubReposResponse = z.infer<typeof githubReposResponse>;
