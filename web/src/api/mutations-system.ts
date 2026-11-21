import type { InstallRequest } from "@patchit/core/api/doctor";
import type { SettableKeyName } from "@patchit/core/api/keys";
import type { SettingsPatch } from "@patchit/core/api/settings";
import { useApiAction, useApiMutation } from "./mutation.ts";
import { useApi } from "./provider.tsx";
import { queryKeys as k } from "./query-keys.ts";

// A provider or URL change moves the model list, the key status and the consent key; a GitHub
// App change moves the device flow's availability and can sign the user out
export function usePatchSettings() {
  const api = useApi();
  return useApiMutation(
    (body: SettingsPatch) => api.patchSettings(body),
    () => [k.settings, k.ai, k.apiKeys, k.doctor, k.daily, k.app, k.github],
  );
}

// DESIGN.md §11.3: keys are write-only. Like the GitHub token, the value comes from a one-shot
// reader, so the mutation cache never holds it; gcTime 0 drops the mutation once reset
export function useSetKey() {
  const api = useApi();
  return useApiMutation(
    ({ name, readOnce }: { name: SettableKeyName; readOnce: () => string }) =>
      api.setKey(name, readOnce()),
    () => [k.apiKeys, k.ai],
    { gcTime: 0 },
  );
}

export function useDeleteKey() {
  const api = useApi();
  return useApiMutation(
    (name: SettableKeyName) => api.deleteKey(name),
    () => [k.apiKeys, k.ai],
  );
}

export function useInstallScanners() {
  const api = useApi();
  return useApiMutation(
    (body: InstallRequest) => api.installScanners(body),
    () => [k.doctor],
  );
}

export function useRefreshThreatData() {
  const api = useApi();
  return useApiAction(
    () => api.refreshThreatData(),
    () => [k.doctor],
  );
}

export function useRunDaily() {
  const api = useApi();
  return useApiAction(
    () => api.runDaily(),
    () => [k.daily, k.repos, k.scans, k.doctor],
  );
}
