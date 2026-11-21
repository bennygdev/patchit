import { parseArgs } from "node:util";
import { type RunMode, runMode } from "@patchit/core/api/common";

export const DEFAULT_PORT = 7824;
const MIN_PORT = 1024;
const MAX_PORT = 65535;

export type StartOptions = {
  readonly mode: RunMode;
  // DESIGN.md §13.1: loopback for npx; the container's own interfaces inside Docker
  readonly host: "127.0.0.1" | "0.0.0.0";
  readonly port: number;
  // DESIGN.md §13.5: with --open, npx opens the launch link in the default browser
  readonly open: boolean;
};

export type OptionsResult =
  | { readonly ok: true; readonly options: StartOptions }
  | { readonly ok: false; readonly message: string };

type Env = Readonly<Record<string, string | undefined>>;

function fail(message: string): OptionsResult {
  return { ok: false, message };
}

type Args = { port?: string; host?: string; open?: boolean };

function readArgs(argv: readonly string[]): Args | null {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { port: { type: "string" }, host: { type: "string" }, open: { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    });
    return values;
  } catch {
    return null;
  }
}

export function parseStartOptions(argv: readonly string[], env: Env): OptionsResult {
  const args = readArgs(argv);
  if (args === null) {
    return fail("patchit doesn't know that option. It takes --port <number> and --open.");
  }
  const mode = runMode.safeParse(env.PATCHIT_MODE ?? "npx");
  if (!mode.success) return fail("PATCHIT_MODE must be npx or docker.");
  // DESIGN.md §2.2 and §13.10: LAN mode isn't in v0.1, so no other address is accepted
  if (args.host !== undefined && mode.data === "docker") {
    return fail(
      "In Docker, patchit listens on all the container's interfaces, and docker run's -p 127.0.0.1:<port>:<port> publishes it on 127.0.0.1 only, so it takes no --host. LAN mode isn't available yet.",
    );
  }
  if (args.host !== undefined && args.host !== "127.0.0.1") {
    return fail("patchit listens on 127.0.0.1 only; LAN mode isn't available yet.");
  }
  if (args.open === true && mode.data === "docker") {
    return fail("--open works with npx only; in Docker, open the link from the container log.");
  }
  const raw = args.port ?? env.PATCHIT_PORT ?? String(DEFAULT_PORT);
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!(port >= MIN_PORT && port <= MAX_PORT)) {
    return fail(`The port must be a number from ${MIN_PORT} to ${MAX_PORT}.`);
  }
  const host = mode.data === "docker" ? "0.0.0.0" : "127.0.0.1";
  return { ok: true, options: { mode: mode.data, host, port, open: args.open === true } };
}

// DESIGN.md §17.5: with env proxies on, Node's fetch may route plain-http Ollama traffic away
export function proxyWarning(env: Env, execArgv: readonly string[]): string | null {
  const flag = "--use-env-proxy";
  const on =
    (env.NODE_USE_ENV_PROXY ?? "") !== "" ||
    (env.NODE_OPTIONS ?? "").split(/\s+/).includes(flag) ||
    execArgv.includes(flag);
  if (!on) return null;
  return (
    "Warning: NODE_USE_ENV_PROXY (or --use-env-proxy) is set, so Node may send patchit's " +
    "requests, including plain-http ones to Ollama, through HTTP_PROXY. Unset it unless you " +
    "trust that proxy."
  );
}
