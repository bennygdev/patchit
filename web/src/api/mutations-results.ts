import type { ConsentRequest, Explanation } from "@patchit/core/api/ai";
import type { CreateIgnoresRequest, DoneResponse } from "@patchit/core/api/findings";
import type { BatchPromptRequest } from "@patchit/core/api/prompts";
import type { ApiResult } from "./client.ts";
import { useApiAction, useApiMutation } from "./mutation.ts";
import { useApi } from "./provider.tsx";
import { queryKeys as k } from "./query-keys.ts";

type InRepo<T> = { repoId: string } & T;

export function useCreateIgnores() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, body }: InRepo<{ body: CreateIgnoresRequest }>) => api.createIgnores(repoId, body),
    () => [k.repos],
  );
}

export function useDeleteIgnore() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, ignoreId }: InRepo<{ ignoreId: string }>) => api.deleteIgnore(repoId, ignoreId),
    () => [k.repos],
  );
}

export function useDismissSuggestion() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, fingerprint }: InRepo<{ fingerprint: string }>) =>
      api.dismissSuggestion(repoId, fingerprint),
    () => [k.repos],
  );
}

export function useResolve() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, fingerprints }: InRepo<{ fingerprints: string[] }>) =>
      api.resolve(repoId, fingerprints),
    () => [k.repos],
  );
}

export function useUnresolve() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, fingerprint }: InRepo<{ fingerprint: string }>) =>
      api.unresolve(repoId, fingerprint),
    () => [k.repos],
  );
}

export function useSetBaseline() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, scanId }: InRepo<{ scanId: string }>) => api.setBaseline(repoId, scanId),
    () => [k.repos],
  );
}

// Generated on request and never stored (DESIGN.md §16.12), so nothing is refetched after
export function useBatchPrompts() {
  const api = useApi();
  return useApiMutation(
    ({ repoId, body }: InRepo<{ body: BatchPromptRequest }>) => api.batchPrompts(repoId, body),
    () => [],
  );
}

export function useGrantConsent() {
  const api = useApi();
  return useApiMutation(
    (body: ConsentRequest) => api.grantConsent(body),
    () => [k.settings, k.ai, k.scans],
  );
}

export function useRevokeConsent() {
  const api = useApi();
  return useApiAction(
    () => api.revokeConsent(),
    () => [k.settings, k.ai],
  );
}

export type ExplainOutcome =
  | { kind: "consent_needed" }
  | { kind: "explained"; explanation: Explanation };

// DESIGN.md §10.6: the preview comes first, and asks for consent before the first send
export function useExplain(repoId: string, unitId: string) {
  const api = useApi();
  return useApiMutation(
    async ({
      regenerate,
      checkFirst,
    }: {
      regenerate: boolean;
      checkFirst: boolean;
    }): Promise<ApiResult<ExplainOutcome>> => {
      if (checkFirst) {
        const preview = await api.previewAi({ repoId, unitId });
        if (!preview.ok) return preview;
        if (preview.data.consentNeeded) return { ok: true, data: { kind: "consent_needed" } };
      }
      const result = await api.explain({ repoId, unitId, regenerate });
      if (!result.ok && result.failure.error.code === "consent_required") {
        return { ok: true, data: { kind: "consent_needed" } };
      }
      if (!result.ok) return result;
      return { ok: true, data: { kind: "explained", explanation: result.data.explanation } };
    },
    (_, outcome) => (outcome.kind === "explained" ? [k.repo(repoId)] : []),
  );
}

export type MarkDoneVars = { fingerprint: string; done: boolean };

// DESIGN.md §3.7: mark an open finding done, or take the mark off; the next scan settles it
export function useMarkDone(repoId: string) {
  const api = useApi();
  return useApiMutation(
    ({ fingerprint, done }: MarkDoneVars): Promise<ApiResult<DoneResponse | null>> =>
      done ? api.markDone(repoId, [fingerprint]) : api.unmarkDone(repoId, fingerprint),
    () => [k.repo(repoId)],
  );
}
