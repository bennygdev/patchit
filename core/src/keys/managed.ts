import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { join } from "node:path";
import { type KeyName, keyName, type RunMode } from "../api/common.ts";
import { checkCompatibleBaseUrl } from "../net/urls.ts";
import { COMPATIBLE_BASE_URL_VAR, EXTERNAL_NAMES, SECRET_FILE_MAX_BYTES } from "./names.ts";
import { checkKeyValue, VALUE_PROBLEM_TEXT } from "./value.ts";

export type ManagedKey = { readonly source: "env" | "secret_file"; readonly value: string };

// Keys set outside patchit, read once at start-up (DESIGN.md §11.2)
export type ManagedKeys = {
  readonly keys: ReadonlyMap<KeyName, ManagedKey>;
  readonly compatibleBaseUrl: string | null;
  readonly problems: readonly string[];
};

export type ManagedOptions = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly secretsDir: string | null;
  // DESIGN.md §10.1: host.docker.internal only in Docker; npx when left out
  readonly mode?: RunMode;
};

type FileRead =
  | { kind: "absent" }
  | { kind: "text"; text: string }
  | { kind: "problem"; why: string };

export async function readManagedKeys(options: ManagedOptions): Promise<ManagedKeys> {
  const keys = new Map<KeyName, ManagedKey>();
  const problems: string[] = [];

  const accept = (name: KeyName, source: ManagedKey["source"], where: string, raw: string) => {
    const checked = checkKeyValue(raw);
    if (checked.ok) keys.set(name, { source, value: checked.value });
    else problems.push(`${where} was ignored: ${VALUE_PROBLEM_TEXT[checked.problem]}.`);
    return checked.ok;
  };

  for (const name of keyName.options) {
    const { envVar, secretFile } = EXTERNAL_NAMES[name];
    const fromEnv = options.env[envVar];
    if (fromEnv !== undefined && fromEnv.trim() !== "" && accept(name, "env", envVar, fromEnv)) {
      continue;
    }
    if (options.secretsDir === null) continue;
    const path = join(options.secretsDir, secretFile);
    const read = await readSecretFile(path);
    if (read.kind === "problem") problems.push(`The secret file ${path} was ignored: ${read.why}.`);
    if (read.kind === "text" && read.text.trim() !== "") {
      accept(name, "secret_file", `The secret file ${path}`, read.text);
    }
  }

  const compatibleBaseUrl = readCompatibleBaseUrl(options, problems);
  if (keys.has("openai-compatible") && compatibleBaseUrl === null) {
    problems.push(
      `The openai-compatible key is used only with ${COMPATIBLE_BASE_URL_VAR}, which isn't set.`,
    );
  }
  return { keys, compatibleBaseUrl, problems };
}

function readCompatibleBaseUrl(options: ManagedOptions, problems: string[]): string | null {
  const raw = options.env[COMPATIBLE_BASE_URL_VAR]?.trim() ?? "";
  if (raw === "") return null;
  const checked = checkCompatibleBaseUrl(raw, { mode: options.mode ?? "npx" });
  if (checked.ok) return raw;
  problems.push(`${COMPATIBLE_BASE_URL_VAR} was ignored: ${checked.reason}`);
  return null;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const TOO_LARGE = `it's ${SECRET_FILE_MAX_BYTES / 1024} KiB or larger`;

// DESIGN.md §11.2: a regular file under 16 KiB; links, FIFOs and devices are refused unopened
async function readSecretFile(path: string): Promise<FileRead> {
  try {
    const found = await lstat(path);
    if (!found.isFile()) return { kind: "problem", why: "it isn't a regular file" };
    if (found.size >= SECRET_FILE_MAX_BYTES) return { kind: "problem", why: TOO_LARGE };
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.ino !== found.ino || opened.dev !== found.dev) {
        return { kind: "problem", why: "it changed while it was being read" };
      }
      const buffer = Buffer.alloc(SECRET_FILE_MAX_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, SECRET_FILE_MAX_BYTES, 0);
      if (bytesRead >= SECRET_FILE_MAX_BYTES) return { kind: "problem", why: TOO_LARGE };
      return { kind: "text", text: UTF8.decode(buffer.subarray(0, bytesRead)) };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (isMissing(error)) return { kind: "absent" };
    if (error instanceof TypeError) return { kind: "problem", why: "it isn't UTF-8 text" };
    return { kind: "problem", why: "it can't be read" };
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
