import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import { join } from "node:path";
import { KEYCHAIN_SERVICE } from "@patchit/core/keys/names";
import { openOsKeychain } from "@patchit/core/keys/os-keychain";
import type { Pins } from "@patchit/core/scanners/install/pins";
import { currentHost } from "@patchit/core/scanners/install/platform";
import { findGit, gitVersion } from "@patchit/core/scanners/run/git";
import { createApp } from "../http/app.ts";
import { type Listening, listen, requestListener } from "../http/listen.ts";
import { newSecret } from "../http/secrets.ts";
import { loadSite, NOT_BUILT } from "../http/site.ts";
import { openServices } from "../services/open.ts";
import type { Services } from "../services/services.ts";
import { resolveDataDir } from "../store/data-dir.ts";
import { composeRoutes } from "./compose.ts";
import { installMissingScanners } from "./first-run.ts";
import { openInBrowser } from "./open-browser.ts";
import { parseStartOptions, proxyWarning, type StartOptions } from "./options.ts";
import { sweepTempFolders } from "./temp-sweep.ts";

// What differs between the source entry and the published bundle
export type Entry = {
  readonly version: string;
  // The built SPA, read once at start-up
  readonly webRoot: string;
  readonly loadPins: () => Promise<Pins>;
  // The published package installs missing scanners at start-up; the source waits for a scan
  readonly installOnStart: boolean;
};

// DESIGN.md §4.5 and §11.2: Docker's verified scanners and its secret files
const DOCKER_SCANNERS = "/opt/patchit/scanners";
const DOCKER_SECRETS = "/run/secrets";

// DESIGN.md §13.9: logs go to stdout
function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

type ListenFailure = Exclude<Listening, { ok: true }>["reason"];

function listenFailure(reason: ListenFailure, { mode, host, port }: StartOptions): string {
  const another = mode === "docker" ? "set PATCHIT_PORT to another port" : "use --port";
  if (reason === "in_use") return `Port ${port} is in use. To start patchit, ${another}.`;
  if (reason === "denied") return `patchit isn't allowed to use port ${port}; ${another}.`;
  return `patchit couldn't listen on ${host}:${port}.`;
}

// Stops taking requests, then lets scans and the AI pass stop and the lock go
function stopOnSignal(server: Server, services: Services): void {
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    void services.close().finally(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

async function start(entry: Entry, options: StartOptions): Promise<Services | string> {
  const dataDir = resolveDataDir({
    mode: options.mode,
    platform: process.platform,
    env: process.env,
    homedir: os.homedir(),
  });
  if (!dataDir.ok) return dataDir.error;
  const docker = options.mode === "docker";
  const keychain = docker
    ? null
    : await openOsKeychain({ service: KEYCHAIN_SERVICE, platform: process.platform });
  const git = await findGit();
  const opened = await openServices({
    mode: options.mode,
    platform: process.platform,
    version: entry.version,
    dataDir: dataDir.path,
    tmpRoot: os.tmpdir(),
    env: process.env,
    fetch: globalThis.fetch,
    keychain,
    secretsDir: docker ? DOCKER_SECRETS : null,
    scannersDir: docker ? DOCKER_SCANNERS : join(dataDir.path, "cache", "scanners"),
    pins: await entry.loadPins(),
    host: currentHost(),
    git,
    gitVersion: git === null ? null : await gitVersion(git),
    hostname: os.hostname(),
    pid: process.pid,
    now: Date.now,
    log: write,
    onLockLost: () => {
      write("Another patchit took over this data folder, so this one is stopping.");
      process.exit(1);
    },
  });
  return opened.ok ? opened.services : opened.message;
}

export async function runPatchit(entry: Entry): Promise<number> {
  const parsed = parseStartOptions(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    write(parsed.message);
    return 2;
  }
  const { options } = parsed;
  const warning = proxyWarning(process.env, process.execArgv);
  if (warning !== null) write(warning);

  const tmp = os.tmpdir();
  // DESIGN.md §6.7: Docker's TMPDIR is /data/tmp, which a fresh bind-mounted /data lacks
  if (options.mode === "docker") await mkdir(tmp, { recursive: true, mode: 0o700 }).catch(() => {});
  const uid = process.getuid?.() ?? null;
  const swept = await sweepTempFolders({ root: tmp, now: Date.now(), uid });
  if (swept.failed > 0) {
    write(`${swept.failed} old patchit temp folders in ${tmp} couldn't be removed.`);
  }
  const services = await start(entry, options);
  if (typeof services === "string") {
    write(services);
    return 1;
  }
  const loaded = await loadSite(entry.webRoot);
  if (!loaded.ok) {
    write(
      loaded.reason === "not built" ? NOT_BUILT : `web/dist couldn't be served: ${loaded.reason}.`,
    );
  }

  const launchToken = newSecret();
  const app = createApp({
    port: options.port,
    launchToken,
    routes: composeRoutes(services),
    site: loaded.ok ? loaded.site : null,
    write,
  });
  const server = createServer(requestListener(app));
  const listening = await listen(server, options.host, options.port);
  if (!listening.ok) {
    write(listenFailure(listening.reason, options));
    await services.close();
    return 1;
  }
  // DESIGN.md §13.5: the one line that prints the launch token, by design
  const link = `http://127.0.0.1:${options.port}/?token=${launchToken}`;
  write(`patchit ${entry.version} is running. Open this link to start:`);
  write(`  ${link}`);
  if (options.open) {
    const { platform, env } = process;
    const opened = await openInBrowser({ url: link, platform, env, launch: spawn });
    if (!opened.ok) write(opened.message);
  }
  stopOnSignal(server, services);
  await services.start();
  if (entry.installOnStart) await installMissingScanners(services.scanners, write);
  return 0;
}
