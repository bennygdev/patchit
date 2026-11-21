import type { ApiFailure } from "./client.ts";

// What the shell shows over every screen: a lost session, or a server that stopped answering
export type ConnectionState = "ok" | "no_session" | "unreachable";

export type Connection = {
  get(): ConnectionState;
  subscribe(listener: () => void): () => void;
  report(failure: ApiFailure | null): void;
};

export function createConnection(): Connection {
  let state: ConnectionState = "ok";
  const listeners = new Set<() => void>();
  const set = (next: ConnectionState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    report(failure) {
      // DESIGN.md §13.5: a session never comes back without the printed link, so this stays
      if (state === "no_session") return;
      if (failure?.error.code === "no_session") set("no_session");
      else if (failure?.error.code === "unreachable") set("unreachable");
      else set("ok");
    },
  };
}
