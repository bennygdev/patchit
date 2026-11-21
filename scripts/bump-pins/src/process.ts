import { spawn } from "node:child_process";
import { join } from "node:path";

export type RunRequest = {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
};

export type RunResult =
  | { ok: true; code: number | null; stdout: string; stderr: string; timedOut: boolean }
  | { ok: false; message: string };

export type Run = (req: RunRequest) => Promise<RunResult>;

export const VERIFIER_TIMEOUT_MS = 5 * 60 * 1000;
export const OUTPUT_CAP_BYTES = 16 * 1024 * 1024;

// Never a shell and never the caller's environment: each verifier gets only what it needs
export const spawnRun: Run = (req) =>
  new Promise((resolve) => {
    const child = spawn(req.command, [...req.args], {
      shell: false,
      env: { ...req.env },
      cwd: req.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let bytes = 0;
    let timedOut = false;
    let overflowed = false;
    const collect = (into: Buffer[]) => (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes <= (req.maxOutputBytes ?? OUTPUT_CAP_BYTES)) into.push(chunk);
      else if (!overflowed) {
        overflowed = true;
        child.kill("SIGKILL");
      }
    };
    child.stdout.on("data", collect(out));
    child.stderr.on("data", collect(err));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, req.timeoutMs ?? VERIFIER_TIMEOUT_MS);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: `couldn't start it (${error.message})` });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (overflowed) return resolve({ ok: false, message: "it printed more than the output cap" });
      const stdout = Buffer.concat(out).toString("utf8");
      resolve({ ok: true, code, stdout, stderr: Buffer.concat(err).toString("utf8"), timedOut });
    });
  });

type Env = Readonly<Record<string, string | undefined>>;

const WINDOWS_SYSTEM = ["SystemRoot", "windir"];
const PROXIES = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy"];
// gh's own sign-in: its token variables, its config folder, and the OS keyring's session
const GH_AUTH = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "APPDATA",
  "HOME",
  "DBUS_SESSION_BUS_ADDRESS",
  "XDG_RUNTIME_DIR",
];

function pick(source: Env, names: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of names) {
    const value = source[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  return env;
}

// cosign and slsa-verifier get a throwaway home, so their TUF caches land in the temp folder
export function sigstoreEnv(source: Env, home: string): Record<string, string> {
  const tmp = join(home, "tmp");
  return {
    ...pick(source, [...WINDOWS_SYSTEM, ...PROXIES]),
    HOME: home,
    USERPROFILE: home,
    TUF_ROOT: join(home, "tuf"),
    XDG_CACHE_HOME: join(home, "cache"),
    TMP: tmp,
    TEMP: tmp,
    TMPDIR: tmp,
  };
}

export function ghEnv(source: Env, cacheDir: string): Record<string, string> {
  return {
    ...pick(source, [...WINDOWS_SYSTEM, ...PROXIES, ...GH_AUTH]),
    XDG_CACHE_HOME: cacheDir,
    GH_NO_UPDATE_NOTIFIER: "1",
    GH_PROMPT_DISABLED: "1",
    GH_SPINNER_DISABLED: "1",
    NO_COLOR: "1",
  };
}

const TOKEN_SHAPES = /\b(?:gh[opsur]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const MIN_SECRET_LENGTH = 8;

// Verifier output is printed, so tokens are cut and control characters can't drive the terminal
export function printable(text: string, secrets: readonly string[]): string {
  let cleaned = text;
  for (const secret of secrets) {
    if (secret.length >= MIN_SECRET_LENGTH) cleaned = cleaned.split(secret).join("[redacted]");
  }
  cleaned = cleaned.replace(TOKEN_SHAPES, "[redacted]");
  return cleaned
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === "\n" || ch === "\t" ? ch : "?"));
}

export function outputLines(
  result: { stdout: string; stderr: string },
  secrets: readonly string[],
): string[] {
  return printable(`${result.stdout}\n${result.stderr}`, secrets)
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "");
}
