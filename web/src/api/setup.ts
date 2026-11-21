import type { ComponentType } from "react";
import type { ApiClient, UploadFile } from "./client.ts";
import { type Connection, createConnection } from "./connection.ts";
import { createHttpClient } from "./http/client.ts";

// Prototype-only pieces, present only when the fake client is built in (vite --mode fake)
export type PrototypeKit = {
  readonly Panel: ComponentType;
  readonly fixLane: () => void;
  readonly sampleFolder: { label: string; files: UploadFile[]; skipped: string[] };
};

export type ApiSetup = {
  readonly client: ApiClient;
  readonly connection: Connection;
  readonly prototype: PrototypeKit | null;
};

// DESIGN.md §2.1: the SPA talks only to its own origin, with the cookie the browser holds
export function createRealSetup(): ApiSetup {
  const connection = createConnection();
  const client = createHttpClient({
    fetch: (input, init) => window.fetch(input, init),
    report: connection.report,
    openEvents: (url) => new EventSource(url),
  });
  return { client, connection, prototype: null };
}
