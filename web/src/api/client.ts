import type {
  ConsentRequest,
  ExplainRequest,
  ExplainResponse,
  ExplanationResponse,
  ModelsResponse,
  PreviewRequest,
  PreviewResponse,
  ProvidersResponse,
} from "@patchit/core/api/ai";
import type { AppInfo } from "@patchit/core/api/app";
import type { DailyStatus, Doctor, InstallRequest } from "@patchit/core/api/doctor";
import type { ErrorCode, ErrorResponse } from "@patchit/core/api/errors";
import type { ScanEvent } from "@patchit/core/api/events";
import type { FindingResponse } from "@patchit/core/api/finding-detail";
import type { FindingsResponse } from "@patchit/core/api/findings";
import type {
  DeviceFlowStart,
  DeviceFlowStatus,
  GithubReposResponse,
  GithubStatus,
  PatResponse,
} from "@patchit/core/api/github";
import type { KeysResponse, SettableKeyName } from "@patchit/core/api/keys";
import type {
  BatchPromptRequest,
  BatchPromptResponse,
  PromptResponse,
} from "@patchit/core/api/prompts";
import type {
  CreateRepoRequest,
  PatchRepoRequest,
  RepoListResponse,
  RepoResponse,
} from "@patchit/core/api/repos";
import type {
  ScanListResponse,
  ScanResponse,
  SkippedPath,
  StartScanRequest,
  StartScanResponse,
} from "@patchit/core/api/scans";
import type { Settings, SettingsPatch } from "@patchit/core/api/settings";
import type { ExportQuery, StatsResponse } from "@patchit/core/api/stats";
import type {
  BaselineResponse,
  CreateIgnoresRequest,
  CreateIgnoresResponse,
  DoneResponse,
  ResolutionsResponse,
} from "@patchit/core/api/triage";
import type { FinishUploadResponse } from "@patchit/core/api/uploads";

// Failures the client finds itself, beside the server's own codes; status 0 means no answer
export type ClientErrorCode =
  | "unreachable"
  | "bad_response"
  | "not_built"
  | "file_unreadable"
  | "cancelled";

// Expected failures are results the screen handles, never throws (DESIGN.md §16.2)
export type ApiFailure = {
  status: number;
  error: Omit<ErrorResponse["error"], "code"> & { code: ErrorCode | ClientErrorCode };
};
export type ApiResult<T> = { ok: true; data: T } | { ok: false; failure: ApiFailure };
export type Done = ApiResult<null>;

export type ScanEventListener = (event: ScanEvent) => void;
export type StreamState =
  | { kind: "live" }
  | { kind: "reconnecting" }
  | { kind: "ended" }
  | { kind: "failed"; failure: ApiFailure };
export type StreamStateListener = (state: StreamState) => void;

// A file the screen picked; read() is called only when its batch is sent
export type UploadFile = { path: string; bytes: number; read(): Promise<Uint8Array> };
export type UploadInput = {
  label: string;
  files: UploadFile[];
  repoId?: string;
  signal?: AbortSignal;
};
export type UploadProgress = { sentFiles: number; sentBytes: number; skipped: SkippedPath[] };

export type ExportFile = { name: string; blob: Blob };

// One method per route the screens use (DESIGN.md §16.18); the real client is a fetch per route
export type ApiClient = {
  getApp(): Promise<ApiResult<AppInfo>>;

  listRepos(): Promise<ApiResult<RepoListResponse>>;
  getRepo(repoId: string): Promise<ApiResult<RepoResponse>>;
  createRepo(body: CreateRepoRequest): Promise<ApiResult<RepoResponse>>;
  patchRepo(repoId: string, body: PatchRepoRequest): Promise<ApiResult<RepoResponse>>;
  forgetRepo(repoId: string): Promise<Done>;
  getStats(repoId: string): Promise<ApiResult<StatsResponse>>;
  exportFile(repoId: string, query: ExportQuery): Promise<ApiResult<ExportFile>>;

  // Folder uploads: create, send batches, finish (DESIGN.md §16.8), as one call here
  uploadFolder(
    input: UploadInput,
    onProgress: (progress: UploadProgress) => void,
  ): Promise<ApiResult<FinishUploadResponse>>;

  getGithub(): Promise<ApiResult<GithubStatus>>;
  startDeviceFlow(): Promise<ApiResult<DeviceFlowStart>>;
  getDeviceFlow(flowId: string): Promise<ApiResult<DeviceFlowStatus>>;
  cancelDeviceFlow(flowId: string): Promise<Done>;
  connectPat(token: string): Promise<ApiResult<PatResponse>>;
  disconnectGithub(): Promise<Done>;
  listGithubRepos(): Promise<ApiResult<GithubReposResponse>>;

  startScan(repoId: string, body: StartScanRequest): Promise<ApiResult<StartScanResponse>>;
  listScans(repoId: string): Promise<ApiResult<ScanListResponse>>;
  getScan(scanId: string): Promise<ApiResult<ScanResponse>>;
  cancelScan(scanId: string): Promise<Done>;
  // SSE in the real client (DESIGN.md §16.10); returns a function that closes the stream
  watchScan(scanId: string, listener: ScanEventListener, onState?: StreamStateListener): () => void;
  resumeAi(scanId: string, extraUnits: number): Promise<Done>;
  stopAi(scanId: string): Promise<Done>;

  listFindings(repoId: string, scan: "latest" | string): Promise<ApiResult<FindingsResponse>>;
  getFinding(repoId: string, fingerprint: string): Promise<ApiResult<FindingResponse>>;
  createIgnores(
    repoId: string,
    body: CreateIgnoresRequest,
  ): Promise<ApiResult<CreateIgnoresResponse>>;
  deleteIgnore(repoId: string, ignoreId: string): Promise<Done>;
  dismissSuggestion(repoId: string, fingerprint: string): Promise<Done>;
  resolve(repoId: string, fingerprints: string[]): Promise<ApiResult<ResolutionsResponse>>;
  unresolve(repoId: string, fingerprint: string): Promise<Done>;
  markDone(repoId: string, fingerprints: string[]): Promise<ApiResult<DoneResponse>>;
  unmarkDone(repoId: string, fingerprint: string): Promise<Done>;
  setBaseline(repoId: string, scanId: string): Promise<ApiResult<BaselineResponse>>;

  getPrompt(repoId: string, unitId: string): Promise<ApiResult<PromptResponse>>;
  batchPrompts(repoId: string, body: BatchPromptRequest): Promise<ApiResult<BatchPromptResponse>>;

  listProviders(): Promise<ApiResult<ProvidersResponse>>;
  listModels(): Promise<ApiResult<ModelsResponse>>;
  previewAi(body: PreviewRequest): Promise<ApiResult<PreviewResponse>>;
  grantConsent(body: ConsentRequest): Promise<Done>;
  revokeConsent(): Promise<Done>;
  explain(body: ExplainRequest): Promise<ApiResult<ExplainResponse>>;
  getExplanation(repoId: string, unitId: string): Promise<ApiResult<ExplanationResponse>>;

  getSettings(): Promise<ApiResult<Settings>>;
  patchSettings(body: SettingsPatch): Promise<ApiResult<Settings>>;
  listKeys(): Promise<ApiResult<KeysResponse>>;
  setKey(name: SettableKeyName, value: string): Promise<Done>;
  deleteKey(name: SettableKeyName): Promise<Done>;

  getDoctor(): Promise<ApiResult<Doctor>>;
  installScanners(body: InstallRequest): Promise<Done>;
  refreshThreatData(): Promise<Done>;
  getDaily(): Promise<ApiResult<DailyStatus>>;
  runDaily(): Promise<Done>;
};
