import {
  type QueryKey,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { ApiResult } from "./client.ts";
import type { ApiError } from "./failure.ts";
import { load } from "./queries.ts";
import { isUnder } from "./query-keys.ts";

export type ApiMutation<V, T> = UseMutationResult<T, ApiError, V>;

export type MutationOptions<V> = {
  gcTime?: number;
  // Query keys whose data the write deleted: dropped after the refetch, never fetched again
  drops?: (vars: V) => readonly QueryKey[];
};

// Every write goes through here; it settles once the queries it touched have been refetched
export function useApiMutation<V, T>(
  run: (vars: V) => Promise<ApiResult<T>>,
  touches: (vars: V, data: T) => readonly QueryKey[],
  options: MutationOptions<V> = {},
): ApiMutation<V, T> {
  const queryClient = useQueryClient();
  const { drops, ...rest } = options;
  return useMutation<T, ApiError, V>({
    ...rest,
    mutationFn: (vars) => load(() => run(vars)),
    onSuccess: async (data, vars) => {
      const gone = drops?.(vars) ?? [];
      const kept = (key: QueryKey) => !gone.some((prefix) => isUnder(key, prefix));
      await Promise.all(
        touches(vars, data).map((queryKey) =>
          queryClient.invalidateQueries({ queryKey, predicate: (q) => kept(q.queryKey) }),
        ),
      );
      for (const queryKey of gone) queryClient.removeQueries({ queryKey });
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
