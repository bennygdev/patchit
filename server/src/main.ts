import { createServer, type Server } from "node:http";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { createApp } from "./http/app.ts";
import { type Listening, listen, requestListener } from "./http/listen.ts";
import { newSecret } from "./http/secrets.ts";
import { loadSite, NOT_BUILT } from "./http/site.ts";
import { composeRoutes, createServices } from "./start/compose.ts";
import { parseStartOptions, proxyWarning, type StartOptions } from "./start/options.ts";
import { sweepTempFolders } from "./start/temp-sweep.ts";
import { PATCHIT_VERSION } from "./version.ts";

const WEB_DIST = fileURLToPath(new URL("../../web/dist/", import.meta.url));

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

function stopOnSignal(server: Server): void {
  const stop = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

async function main(): Promise<number> {
  const parsed = parseStartOptions(process.argv.slice(2), process.env);
  if (!parsed.ok) {
    write(parsed.message);
    return 2;
  }
  const { options } = parsed;
  const warning = proxyWarning(process.env, process.execArgv);
  if (warning !== null) write(warning);

  const tmp = os.tmpdir();
  const uid = process.getuid?.() ?? null;
  const swept = await sweepTempFolders({ root: tmp, now: Date.now(), uid });
  if (swept.failed > 0) {
    write(`${swept.failed} old patchit temp folders in ${tmp} couldn't be removed.`);
  }
  const loaded = await loadSite(WEB_DIST);
  if (!loaded.ok) {
    write(
      loaded.reason === "not built" ? NOT_BUILT : `web/dist couldn't be served: ${loaded.reason}.`,
    );
  }

  const launchToken = newSecret();
  const app = createApp({
    port: options.port,
    launchToken,
    routes: await composeRoutes(createServices(options)),
    site: loaded.ok ? loaded.site : null,
    write,
  });
  const server = createServer(requestListener(app));
  const listening = await listen(server, options.host, options.port);
  if (!listening.ok) {
    write(listenFailure(listening.reason, options));
    return 1;
  }
  // DESIGN.md §13.5: the one line that prints the launch token, by design
  write(`patchit ${PATCHIT_VERSION} is running. Open this link to start:`);
  write(`  http://127.0.0.1:${options.port}/?token=${launchToken}`);
  stopOnSignal(server);
  return 0;
}

process.exitCode = await main();
