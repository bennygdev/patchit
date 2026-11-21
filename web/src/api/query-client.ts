import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./failure.ts";

const RETRIED = new Set(["unreachable", "internal_error", "upstream_error"]);

// A 4xx is the same next time, and so are 503s (missing setup) and answers the page can't read
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2 || !(error instanceof ApiError)) return false;
  return RETRIED.has(error.failure.error.code);
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, staleTime: 5_000, retry: shouldRetry },
      mutations: { retry: false },
    },
  });
}
