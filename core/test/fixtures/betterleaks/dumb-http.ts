import { spawn as nodeSpawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, normalize, sep } from "node:path";
import type { SpawnFn } from "../../../src/scanners/run/kill.ts";

export type FakeGithub = {
  readonly base: string;
  readonly requests: { path: string; authorized: boolean }[];
  readonly close: () => Promise<void>;
};

// git's "dumb" HTTP (plain files) on 127.0.0.1; 401 without the expected Authorization header
export async function startFakeGithub(
  bareRepo: string,
  authorization: string,
): Promise<FakeGithub> {
  const requests: FakeGithub["requests"] = [];
  const root = normalize(bareRepo);
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    const authorized = req.headers.authorization === authorization;
    requests.push({ path, authorized });
    if (!authorized) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="fake"' }).end();
      return;
    }
    const inner = path.replace(/^\/[^/]+\/[^/]+\.git\//, "");
    const file = normalize(join(root, ...inner.split("/")));
    if (!file.startsWith(root + sep)) {
      res.writeHead(404).end();
      return;
    }
    readFile(file).then(
      (body) => res.writeHead(200, { "content-type": "application/octet-stream" }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

export type SpawnCall = { file: string; args: string[]; env: Record<string, string> };

// Records every spawn. `rewriteHost` re-targets the github.com extraheader at the fake host,
// since git sends it only to the URL its key names.
export function spyingSpawn(calls: SpawnCall[], rewriteHost: string | null = null): SpawnFn {
  return (file, args, options) => {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(options.env ?? {})) {
      if (value !== undefined) env[key] = value;
    }
    calls.push({ file, args: [...args], env: { ...env } });
    if (rewriteHost !== null && env.GIT_CONFIG_KEY_0 === "http.https://github.com/.extraheader") {
      env.GIT_CONFIG_KEY_0 = `http.${rewriteHost}/.extraheader`;
    }
    return nodeSpawn(file, args, { ...options, env });
  };
}
