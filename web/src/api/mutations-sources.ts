import type { CreateRepoRequest, PatchRepoRequest } from "@patchit/core/api/repos";
import type { StartScanRequest } from "@patchit/core/api/scans";
import type { ExportQuery } from "@patchit/core/api/stats";
import type { UploadInput, UploadProgress } from "./client.ts";
import { useApiAction, useApiMutation } from "./mutation.ts";
import { useApi } from "./provider.tsx";
import { queryKeys as k } from "./query-keys.ts";

export function useCreateRepo() {
  const api = useApi();
  return useApiMutation(
    (body: CreateRepoRequest) => api.createRepo(body),
    () => [k.repos, k.githubRepos],
  );
}

// Save a repository and scan it at once, as Welcome and the GitHub list do
export function useAddAndScan() {
  const api = useApi();
  return useApiMutation(
    async (body: CreateRepoRequest) => {
      const created = await api.createRepo(body);
      if (!created.ok) return created;
      return api.startScan(created.data.repo.id, { history: false, trigger: "user" });
    },
    () => [k.repos, k.githubRepos, k.scans],
  );
}

export function usePatchRepo() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, body }: { repoId: string; body: PatchRepoRequest }) => api.patchRepo(repoId, body),
    () => [k.repos],
  );
}

export function useForgetRepo() {
  const api = useApi();
  return useApiMutation(
    (repoId: string) => api.forgetRepo(repoId),
    () => [k.repos, k.scans, k.githubRepos],
    { drops: (repoId) => [k.repo(repoId)] },
  );
}

export function useStartScan() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, body }: { repoId: string; body: StartScanRequest }) => api.startScan(repoId, body),
    () => [k.repos, k.scans],
  );
}

export function useCancelScan() {
  const api = useApi();
  return useApiMutation(
    (scanId: string) => api.cancelScan(scanId),
    () => [k.repos, k.scans],
  );
}

export function useResumeAi() {
  const api = useApi();
  return useApiMutation(
    ({ scanId, extraUnits }: { scanId: string; extraUnits: number }) =>
      api.resumeAi(scanId, extraUnits),
    () => [k.scans],
  );
}

export function useStopAi() {
  const api = useApi();
  return useApiMutation(
    (scanId: string) => api.stopAi(scanId),
    () => [k.scans],
  );
}

export function useUploadFolder() {
  const api = useApi();
  return useApiMutation(
    ({ input, onProgress }: { input: UploadInput; onProgress: (p: UploadProgress) => void }) =>
      api.uploadFolder(input, onProgress),
    () => [k.repos, k.scans],
  );
}

export function useExportFile() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, query }: { repoId: string; query: ExportQuery }) => api.exportFile(repoId, query),
    () => [],
  );
}

export function useStartDeviceFlow() {
  const api = useApi();
  return useApiAction(
    () => api.startDeviceFlow(),
    () => [],
  );
}

export function useCancelDeviceFlow() {
  const api = useApi();
  return useApiMutation(
    (flowId: string) => api.cancelDeviceFlow(flowId),
    (flowId) => [k.device(flowId)],
  );
}

// A token is sent once and kept nowhere in the page (DESIGN.md §13.8): a one-shot reader, so
// the mutation cache holds a function that has already given it up, never the token itself
export function useConnectPat() {
  const api = useApi();
  return useApiMutation(
    (readOnce: () => string) => api.connectPat(readOnce()),
    () => [k.github, k.settings],
  );
}

export function useDisconnectGithub() {
  const api = useApi();
  return useApiAction(
    () => api.disconnectGithub(),
    () => [k.github, k.settings],
  );
}
