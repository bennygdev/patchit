import { createContext, type ReactNode, useContext, useSyncExternalStore } from "react";
import type { ApiClient } from "./client.ts";
import type { ConnectionState } from "./connection.ts";
import type { ApiSetup, PrototypeKit } from "./setup.ts";

const ApiContext = createContext<ApiSetup | null>(null);

export function ApiProvider({ setup, children }: { setup: ApiSetup; children: ReactNode }) {
  return <ApiContext.Provider value={setup}>{children}</ApiContext.Provider>;
}

function useSetup(): ApiSetup {
  const setup = useContext(ApiContext);
  if (!setup) throw new Error("useApi needs an ApiProvider above it");
  return setup;
}

export function useApi(): ApiClient {
  return useSetup().client;
}

export function useConnection(): ConnectionState {
  const { connection } = useSetup();
  return useSyncExternalStore(connection.subscribe, connection.get);
}

// null outside the prototype: screens show prototype-only pieces only when it's there
export function usePrototype(): PrototypeKit | null {
  return useSetup().prototype;
}
