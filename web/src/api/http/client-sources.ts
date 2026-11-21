import { appInfo } from "@patchit/core/api/app";
import {
  deviceFlowStart,
  deviceFlowStatus,
  githubReposResponse,
  githubStatus,
  patResponse,
} from "@patchit/core/api/github";
import { repoListResponse, repoResponse } from "@patchit/core/api/repos";
import { statsResponse } from "@patchit/core/api/stats";
import type { ApiClient, ApiResult, ExportFile } from "../client.ts";
import { api, type Requester, withQuery } from "./request.ts";
import { uploadFolder } from "./upload.ts";

type SourceMethods = Pick<
  ApiClient,
  | "getApp"
  | "listRepos"
  | "getRepo"
  | "createRepo"
  | "patchRepo"
  | "forgetRepo"
  | "getStats"
  | "exportFile"
  | "uploadFolder"
  | "getGithub"
  | "startDeviceFlow"
  | "getDeviceFlow"
  | "cancelDeviceFlow"
  | "connectPat"
  | "disconnectGithub"
  | "listGithubRepos"
>;

// DESIGN.md §15: the server names the file; anything else falls back to a plain name
const FILE_NAME = /filename="([A-Za-z0-9._-]{1,200})"/;

function fileName(response: Response, format: string): string {
  const match = FILE_NAME.exec(response.headers.get("content-disposition") ?? "");
  return match?.[1] ?? `patchit-export.${format}`;
}

export function sourcesApi(r: Requester): SourceMethods {
  return {
    getApp: () => r.json("GET", api`/api/app`, appInfo),

    listRepos: () => r.json("GET", api`/api/repos`, repoListResponse),
    getRepo: (repoId) => r.json("GET", api`/api/repos/${repoId}`, repoResponse),
    createRepo: (body) => r.json("POST", api`/api/repos`, repoResponse, body),
    patchRepo: (repoId, body) => r.json("PATCH", api`/api/repos/${repoId}`, repoResponse, body),
    forgetRepo: (repoId) => r.done("DELETE", api`/api/repos/${repoId}`),
    getStats: (repoId) => r.json("GET", api`/api/repos/${repoId}/stats`, statsResponse),
    async exportFile(repoId, query): Promise<ApiResult<ExportFile>> {
      const path = withQuery(api`/api/repos/${repoId}/export`, query);
      const sent = await r.send("GET", path);
      if (!sent.ok) return sent;
      return {
        ok: true,
        data: { name: fileName(sent.data, query.format), blob: await sent.data.blob() },
      };
    },
    uploadFolder: (input, onProgress) => uploadFolder(r, input, onProgress),

    getGithub: () => r.json("GET", api`/api/github`, githubStatus),
    startDeviceFlow: () => r.json("POST", api`/api/github/device`, deviceFlowStart),
    getDeviceFlow: (flowId) => r.json("GET", api`/api/github/device/${flowId}`, deviceFlowStatus),
    cancelDeviceFlow: (flowId) => r.done("DELETE", api`/api/github/device/${flowId}`),
    connectPat: (token) => r.json("POST", api`/api/github/pat`, patResponse, { token }),
    disconnectGithub: () => r.done("DELETE", api`/api/github`),
    listGithubRepos: () => r.json("GET", api`/api/github/repos`, githubReposResponse),
  };
}
