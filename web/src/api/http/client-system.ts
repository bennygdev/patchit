import {
  explainResponse,
  explanationResponse,
  modelsResponse,
  previewResponse,
  providersResponse,
} from "@patchit/core/api/ai";
import { dailyStatus, doctor } from "@patchit/core/api/doctor";
import { keysResponse } from "@patchit/core/api/keys";
import { settings } from "@patchit/core/api/settings";
import type { ApiClient } from "../client.ts";
import { api, type Requester } from "./request.ts";

type SystemMethods = Pick<
  ApiClient,
  | "listProviders"
  | "listModels"
  | "previewAi"
  | "grantConsent"
  | "revokeConsent"
  | "explain"
  | "getExplanation"
  | "getSettings"
  | "patchSettings"
  | "listKeys"
  | "setKey"
  | "deleteKey"
  | "getDoctor"
  | "installScanners"
  | "refreshThreatData"
  | "getDaily"
  | "runDaily"
>;

export function systemApi(r: Requester): SystemMethods {
  return {
    listProviders: () => r.json("GET", api`/api/ai/providers`, providersResponse),
    listModels: () => r.json("GET", api`/api/ai/models`, modelsResponse),
    previewAi: (body) => r.json("POST", api`/api/ai/preview`, previewResponse, body),
    grantConsent: (body) => r.done("POST", api`/api/ai/consent`, body),
    revokeConsent: () => r.done("DELETE", api`/api/ai/consent`),
    explain: (body) => r.json("POST", api`/api/ai/explain`, explainResponse, body),
    getExplanation: (repoId, unitId) =>
      r.json("GET", api`/api/repos/${repoId}/explanations/${unitId}`, explanationResponse),

    getSettings: () => r.json("GET", api`/api/settings`, settings),
    patchSettings: (body) => r.json("PATCH", api`/api/settings`, settings, body),
    listKeys: () => r.json("GET", api`/api/keys`, keysResponse),
    // DESIGN.md §13.8: the value goes out once in the body and nothing here keeps it
    setKey: (name, value) => r.done("PUT", api`/api/keys/${name}`, { value }),
    deleteKey: (name) => r.done("DELETE", api`/api/keys/${name}`),

    getDoctor: () => r.json("GET", api`/api/doctor`, doctor),
    installScanners: (body) => r.done("POST", api`/api/doctor/install`, body),
    refreshThreatData: () => r.done("POST", api`/api/threat/refresh`),
    getDaily: () => r.json("GET", api`/api/daily`, dailyStatus),
    runDaily: () => r.done("POST", api`/api/daily/run`),
  };
}
