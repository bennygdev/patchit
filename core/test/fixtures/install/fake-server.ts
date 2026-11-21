import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Route = {
  body: Buffer;
  status?: number;
  // A number lies about the length; null sends the body chunked, with no Content-Length
  contentLength?: number | null;
  dropAfter?: number;
  headersOnly?: boolean;
};

export type FakeServer = {
  base: string;
  routes: Map<string, Route>;
  requests: { path: string; acceptEncoding: string | undefined }[];
  close: () => Promise<void>;
};

// A release host on 127.0.0.1: tests point the injected fetch at it instead of github.com
export async function startFakeServer(): Promise<FakeServer> {
  const routes = new Map<string, Route>();
  const requests: FakeServer["requests"] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    requests.push({ path, acceptEncoding: req.headers["accept-encoding"] });
    const route = routes.get(path);
    if (route === undefined) {
      res.writeHead(404).end();
      return;
    }
    const length = route.contentLength === undefined ? route.body.length : route.contentLength;
    res.writeHead(route.status ?? 200, length === null ? {} : { "content-length": String(length) });
    if (route.headersOnly === true) {
      res.flushHeaders();
      return;
    }
    if (route.dropAfter !== undefined) {
      res.write(route.body.subarray(0, route.dropAfter), () => res.destroy());
      return;
    }
    res.end(route.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    routes,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

// Stands in for the allowlisted client: github.com release URLs go to the fake server
export function fetchVia(server: FakeServer): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("https://github.com/")) throw new Error(`unexpected URL ${url}`);
    return fetch(`${server.base}/${url.slice("https://github.com/".length)}`, init);
  };
}
