import type { DailyStatus, Doctor } from "@patchit/core/api/doctor";
import type { DeviceFlowStatus } from "@patchit/core/api/github";
import type { ScanSummary } from "@patchit/core/api/scans";
import {
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
  useQuery,
} from "@tanstack/react-query";
import type { ApiResult } from "./client.ts";
import { ApiError, asApiError, unwrap } from "./failure.ts";
import { useApi } from "./provider.tsx";
import { queryKeys } from "./query-keys.ts";

type Extra<T> = Omit<UseQueryOptions<T, ApiError, T, QueryKey>, "queryKey" | "queryFn">;
export type ApiQuery<T> = UseQueryResult<T, ApiError>;

export async function load<T>(run: () => Promise<ApiResult<T>>): Promise<T> {
  try {
    return unwrap(await run());
  } catch (error) {
    if (!(error instanceof ApiError)) console.error("patchit: a request failed in the page", error);
    throw asApiError(error);
  }
}

// Every read goes through here: data is the parsed answer, error is the typed failure
function useApiQuery<T>(
  queryKey: QueryKey,
  run: () => Promise<ApiResult<T>>,
  extra: Extra<T> = {},
): ApiQuery<T> {
  return useQuery<T, ApiError, T, QueryKey>({ queryKey, queryFn: () => load(run), ...extra });
}

export function useAppInfo() {
  const api = useApi();
  return useApiQuery(queryKeys.app, () => api.getApp(), { staleTime: Number.POSITIVE_INFINITY });
}

export function useRepos() {
  const api = useApi();
  return useApiQuery(queryKeys.repos, () => api.listRepos());
}

export function useRepo(repoId: string) {
  const api = useApi();
  return useApiQuery(queryKeys.repo(repoId), () => api.getRepo(repoId));
}

export function useStats(repoId: string) {
  const api = useApi();
  return useApiQuery(queryKeys.stats(repoId), () => api.getStats(repoId));
}

export function useRepoScans(repoId: string) {
  const api = useApi();
  return useApiQuery(queryKeys.repoScans(repoId), () => api.listScans(repoId));
}

// The scan history across every saved repository, newest first
export function useAllScans(refetchInterval: number | false = false) {
  const api = useApi();
  return useApiQuery<ScanSummary[]>(
    queryKeys.scans,
    async () => {
      const repos = await api.listRepos();
      if (!repos.ok) return repos;
      const lists = await Promise.all(repos.data.repos.map((r) => api.listScans(r.id)));
      const failed = lists.find((l) => !l.ok);
      if (failed && !failed.ok) return failed;
      const all = lists.flatMap((l) => (l.ok ? l.data.scans : []));
      all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return { ok: true, data: all };
    },
    // A failed list waits for Try again rather than asking every few seconds
    { refetchInterval: (query) => (query.state.status === "error" ? false : refetchInterval) },
  );
}

export function useScan(scanId: string) {
  const api = useApi();
  return useApiQuery(queryKeys.scan(scanId), () => api.getScan(scanId));
}

export function useFindings(repoId: string, scan: "latest" | string = "latest") {
  const api = useApi();
  return useApiQuery(queryKeys.findings(repoId, scan), () => api.listFindings(repoId, scan));
}

export function useFinding(repoId: string, fingerprint: string) {
  const api = useApi();
  return useApiQuery(queryKeys.finding(repoId, fingerprint), () =>
    api.getFinding(repoId, fingerprint),
  );
}

export function usePrompt(repoId: string, unitId: string, enabled = true) {
  const api = useApi();
  return useApiQuery(queryKeys.prompt(repoId, unitId), () => api.getPrompt(repoId, unitId), {
    enabled,
  });
}

export function useExplanation(repoId: string, unitId: string, enabled = true) {
  const api = useApi();
  return useApiQuery(
    queryKeys.explanation(repoId, unitId),
    () => api.getExplanation(repoId, unitId),
    { enabled },
  );
}

export function useGithub() {
  const api = useApi();
  return useApiQuery(queryKeys.github, () => api.getGithub());
}

export function useGithubRepos() {
  const api = useApi();
  return useApiQuery(queryKeys.githubRepos, () => api.listGithubRepos());
}

// DESIGN.md §16.6: the web polls every 2 seconds; the server does GitHub's polling
export const DEVICE_POLL_MS = 2000;

export function useDeviceFlow(flowId: string) {
  const api = useApi();
  return useApiQuery<DeviceFlowStatus>(queryKeys.device(flowId), () => api.getDeviceFlow(flowId), {
    refetchInterval: (query) => {
      const state = query.state.data?.state;
      return state === undefined || state === "pending" ? DEVICE_POLL_MS : false;
    },
  });
}

export function useProviders() {
  const api = useApi();
  return useApiQuery(queryKeys.providers, () => api.listProviders());
}

// Each try sends the key to the provider, so a rejected key isn't tried again by itself
export function useModels(provider: string | null) {
  const api = useApi();
  return useApiQuery(queryKeys.models(provider), () => api.listModels(), {
    enabled: provider !== null,
    retry: false,
  });
}

// POST /api/ai/preview changes nothing, so it's read like a query (DESIGN.md §10.6)
export function usePreview(repoId: string, unitId: string, enabled = true) {
  const api = useApi();
  return useApiQuery(queryKeys.preview(repoId, unitId), () => api.previewAi({ repoId, unitId }), {
    enabled,
  });
}

export function useSettings() {
  const api = useApi();
  return useApiQuery(queryKeys.settings, () => api.getSettings());
}

export function useApiKeys() {
  const api = useApi();
  return useApiQuery(queryKeys.apiKeys, () => api.listKeys());
}

// Settings polls while scanners install or threat data refreshes in the background
export function useDoctor(refetchInterval: Extra<Doctor>["refetchInterval"] = false) {
  const api = useApi();
  return useApiQuery(queryKeys.doctor, () => api.getDoctor(), { refetchInterval });
}

export function useDaily(refetchInterval: Extra<DailyStatus>["refetchInterval"] = false) {
  const api = useApi();
  return useApiQuery(queryKeys.daily, () => api.getDaily(), { refetchInterval });
}
