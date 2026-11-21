import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import type { App } from "./app.ts";
import { apiError } from "./errors.ts";
import { secureHeaders } from "./headers.ts";

export type Listener = (incoming: IncomingMessage, outgoing: ServerResponse) => Promise<void>;

export type Listening =
  | { readonly ok: true; readonly port: number }
  | { readonly ok: false; readonly reason: "in_use" | "denied" | "failed" };

// A request the adapter can't turn into a URL (a bad Host or target) still gets JSON and headers
export function requestListener(app: App): Listener {
  return getRequestListener(app.hono.fetch, {
    errorHandler: () => {
      app.log.note("Refused a request that couldn't be read.");
      const response = apiError("invalid_request", "The request couldn't be read.");
      secureHeaders(response.headers, true);
      return response;
    },
  });
}

export function listen(server: Server, host: string, port: number): Promise<Listening> {
  return new Promise((resolve) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      if (error.code === "EADDRINUSE") resolve({ ok: false, reason: "in_use" });
      else if (error.code === "EACCES") resolve({ ok: false, reason: "denied" });
      else resolve({ ok: false, reason: "failed" });
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resolve(
        typeof address === "object" && address !== null
          ? { ok: true, port: address.port }
          : { ok: false, reason: "failed" },
      );
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}
