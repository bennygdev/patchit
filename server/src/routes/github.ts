import { emptyBody } from "@patchit/core/api/common";
import {
  type DeviceFlowStart,
  type GithubReposResponse,
  type GithubStatus,
  githubReposResponse,
  type PatResponse,
  patRequest,
} from "@patchit/core/api/github";
import { installUrl, REVOKE_URL } from "@patchit/core/github/app";
import { connectWithPat } from "@patchit/core/github/pat";
import { z } from "zod";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { githubError, notFound } from "./fail.ts";

const flowParams = z.strictObject({ flowId: z.uuid() });
const NO_FLOW = "That GitHub sign-in isn't running any more. Start again.";

// Classic tokens reach every repository the account can; fine-grained ones only those chosen
export const CLASSIC_TOKEN_WARNING =
  "This is a classic token, which can reach every repository your account can. A fine-grained token with Contents read on the repositories you pick is safer.";

// DESIGN.md §16.6 and §11.4
export function githubRoutes(s: Services): ApiRoute[] {
  const { auth, client, flows } = s.github;
  const setLogin = (login: string | null) =>
    s.settings.update((f) => ({ ...f, github: { ...f.github, login } }));
  return [
    readRoute({
      method: "GET",
      path: "/api/github",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const connection = await auth.connection();
        const answer: GithubStatus = {
          ...connection,
          login: connection.connected ? s.settings.current().github.login : null,
          installUrl: installUrl(s.github.app()),
          revokeUrl: REVOKE_URL,
        };
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/github/device",
      params: noParams,
      query: noQuery,
      body: emptyBody,
      handle: async () => {
        const started = await flows.start();
        if (!started.ok) return githubError(started);
        const answer: DeviceFlowStart = started.flow;
        return Response.json(answer, { status: 201 });
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/github/device/:flowId",
      params: flowParams,
      query: noQuery,
      handle: ({ c, params }) => {
        const status = flows.status(params.flowId);
        return status === null ? notFound(NO_FLOW) : c.json(status);
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/github/device/:flowId",
      params: flowParams,
      query: noQuery,
      handle: ({ c, params }) =>
        flows.cancel(params.flowId) ? c.body(null, 204) : notFound(NO_FLOW),
    }),
    writeRoute({
      method: "POST",
      path: "/api/github/pat",
      params: noParams,
      query: noQuery,
      body: patRequest,
      handle: async ({ c, body }) => {
        const connected = await connectWithPat(
          { apiFetch: s.github.apiFetch, auth, now: s.now },
          body.token,
        );
        if (!connected.ok) return githubError(connected);
        await setLogin(connected.login);
        const classic = body.token.startsWith("ghp_");
        const answer: PatResponse = {
          login: connected.login,
          warning: classic ? CLASSIC_TOKEN_WARNING : null,
        };
        return c.json(answer);
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/github",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const out = await auth.disconnect();
        if (!out.ok) return githubError(out);
        await setLogin(null);
        return c.body(null, 204);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/github/repos",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const listed = await client.listRepos();
        if (!listed.ok) return githubError(listed);
        const { repos: saved } = await s.store.repos.list();
        const savedId = (owner: string, name: string) =>
          saved.find(
            (r) =>
              r.kind === "github" &&
              r.github.owner.toLowerCase() === owner.toLowerCase() &&
              r.github.name.toLowerCase() === name.toLowerCase(),
          )?.id ?? null;
        const answer: GithubReposResponse = {
          installations: listed.installations,
          repos: listed.repos.map((r) => ({ ...r, repoId: savedId(r.owner, r.name) })),
          truncated: listed.truncated,
        };
        // GitHub's answer was checked field by field; this makes sure the shape still holds
        const checked = githubReposResponse.safeParse(answer);
        if (!checked.success) {
          return apiError("upstream_error", "GitHub answered in a shape patchit doesn't expect.");
        }
        return c.json(checked.data);
      },
    }),
  ];
}
