import {
  type QueryKey,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { ApiResult } from "./client.ts";
import type { ApiError } from "./failure.ts";
import { load } from "./queries.ts";

export type ApiMutation<V, T> = UseMutationResult<T, ApiError, V>;

// Every write goes through here; it settles once the queries it touched have been refetched
export function useApiMutation<V, T>(
  run: (vars: V) => Promise<ApiResult<T>>,
  touches: (vars: V, data: T) => readonly QueryKey[],
  options: { gcTime?: number } = {},
): ApiMutation<V, T> {
  const queryClient = useQueryClient();
  return useMutation<T, ApiError, V>({
    ...options,
    mutationFn: (vars) => load(() => run(vars)),
    onSuccess: async (data, vars) => {
      await Promise.all(
        touches(vars, data).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
    },
  });
}

// A write that takes nothing, so its mutate() is called with no argument
export function useApiAction<T>(
  run: () => Promise<ApiResult<T>>,
  touches: () => readonly QueryKey[],
): ApiMutation<void, T> {
  return useApiMutation<void, T>(() => run(), touches);
}
