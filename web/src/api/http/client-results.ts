import { findingResponse } from "@patchit/core/api/finding-detail";
import { findingsResponse } from "@patchit/core/api/findings";
import { batchPromptResponse, promptResponse } from "@patchit/core/api/prompts";
import { scanListResponse, scanResponse, startScanResponse } from "@patchit/core/api/scans";
import {
  baselineResponse,
  createIgnoresResponse,
  doneResponse,
  resolutionsResponse,
} from "@patchit/core/api/triage";
import type { ApiClient } from "../client.ts";
import { type StreamDeps, watchEvents } from "./events.ts";
import { api, type Requester, withQuery } from "./request.ts";

type ResultMethods = Pick<
  ApiClient,
  | "startScan"
  | "listScans"
  | "getScan"
  | "cancelScan"
  | "watchScan"
  | "resumeAi"
  | "stopAi"
  | "listFindings"
  | "getFinding"
  | "createIgnores"
  | "deleteIgnore"
  | "dismissSuggestion"
  | "resolve"
  | "unresolve"
  | "markDone"
  | "unmarkDone"
  | "setBaseline"
  | "getPrompt"
  | "batchPrompts"
>;

export type EventDeps = Omit<StreamDeps, "probe">;

export function resultsApi(r: Requester, events: EventDeps): ResultMethods {
  const getScan = (scanId: string) => r.json("GET", api`/api/scans/${scanId}`, scanResponse);
  return {
    startScan: (repoId, body) =>
      r.json("POST", api`/api/repos/${repoId}/scans`, startScanResponse, body),
    listScans: (repoId) => r.json("GET", api`/api/repos/${repoId}/scans`, scanListResponse),
    getScan,
    cancelScan: (scanId) => r.done("POST", api`/api/scans/${scanId}/cancel`),
    watchScan(scanId, listener, onState) {
      const url = api`/api/scans/${scanId}/events`.path;
      return watchEvents(url, { ...events, probe: () => getScan(scanId) }, listener, onState);
    },
    resumeAi: (scanId, extraUnits) =>
      r.done("POST", api`/api/scans/${scanId}/ai/resume`, { extraUnits }),
    stopAi: (scanId) => r.done("POST", api`/api/scans/${scanId}/ai/stop`),

    listFindings: (repoId, scan) =>
      r.json("GET", withQuery(api`/api/repos/${repoId}/findings`, { scan }), findingsResponse),
    getFinding: (repoId, fingerprint) =>
      r.json("GET", api`/api/repos/${repoId}/findings/${fingerprint}`, findingResponse),
    createIgnores: (repoId, body) =>
      r.json("POST", api`/api/repos/${repoId}/ignores`, createIgnoresResponse, body),
    deleteIgnore: (repoId, ignoreId) =>
      r.done("DELETE", api`/api/repos/${repoId}/ignores/${ignoreId}`),
    dismissSuggestion: (repoId, fingerprint) =>
      r.done("POST", api`/api/repos/${repoId}/findings/${fingerprint}/dismiss-suggestion`),
    resolve: (repoId, fingerprints) =>
      r.json("POST", api`/api/repos/${repoId}/resolutions`, resolutionsResponse, { fingerprints }),
    unresolve: (repoId, fingerprint) =>
      r.done("DELETE", api`/api/repos/${repoId}/resolutions/${fingerprint}`),
    markDone: (repoId, fingerprints) =>
      r.json("POST", api`/api/repos/${repoId}/done`, doneResponse, { fingerprints }),
    unmarkDone: (repoId, fingerprint) =>
      r.done("DELETE", api`/api/repos/${repoId}/done/${fingerprint}`),
    setBaseline: (repoId, scanId) =>
      r.json("PUT", api`/api/repos/${repoId}/baseline`, baselineResponse, { scanId }),

    getPrompt: (repoId, unitId) =>
      r.json("GET", api`/api/repos/${repoId}/prompts/${unitId}`, promptResponse),
    batchPrompts: (repoId, body) =>
      r.json("POST", api`/api/repos/${repoId}/prompts/batch`, batchPromptResponse, body),
  };
}
