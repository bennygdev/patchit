import { createContext, type ReactNode, useContext } from "react";
import type { ApiClient, ApiResult } from "./client.ts";

const ApiContext = createContext<ApiClient | null>(null);

export function ApiProvider({ client, children }: { client: ApiClient; children: ReactNode }) {
  return <ApiContext.Provider value={client}>{children}</ApiContext.Provider>;
}

export function useApi(): ApiClient {
  const client = useContext(ApiContext);
  if (!client) throw new Error("useApi needs an ApiProvider above it");
  return client;
}

// Query data is the result itself, so a screen handles a failure as plain data
export function dataOf<T>(result: ApiResult<T> | undefined): T | undefined {
  return result?.ok ? result.data : undefined;
}
