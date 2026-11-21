import path from "node:path";
import type { RunMode } from "@patchit/core/api/common";

export const DATA_DIR_ENV = "PATCHIT_DATA_DIR";
export const DOCKER_DATA_DIR = "/data";
const APP_FOLDER = "patchit";

export type DataDirInput = {
  mode: RunMode;
  platform: NodeJS.Platform;
  env: Readonly<Record<string, string | undefined>>;
  homedir: string;
};

export type DataDirResult = { ok: true; path: string } | { ok: false; error: string };

function pathFor(platform: NodeJS.Platform): path.PlatformPath {
  return platform === "win32" ? path.win32 : path.posix;
}

// An env value counts only when it's set and absolute; XDG says relative values are ignored
function absoluteEnv(
  env: DataDirInput["env"],
  name: string,
  api: path.PlatformPath,
): string | null {
  const value = env[name];
  return value !== undefined && value !== "" && api.isAbsolute(value) ? value : null;
}

// DESIGN.md §12.1: the data folder per mode and OS, unless PATCHIT_DATA_DIR overrides it
export function resolveDataDir(input: DataDirInput): DataDirResult {
  const api = pathFor(input.platform);
  const override = input.env[DATA_DIR_ENV];
  if (override !== undefined && override !== "") {
    if (!api.isAbsolute(override)) {
      return { ok: false, error: `${DATA_DIR_ENV} must be an absolute path to a folder.` };
    }
    return { ok: true, path: api.resolve(override) };
  }
  if (input.mode === "docker") return { ok: true, path: DOCKER_DATA_DIR };
  if (!api.isAbsolute(input.homedir)) {
    return { ok: false, error: `No home folder was found. Set ${DATA_DIR_ENV} to a folder.` };
  }
  if (input.platform === "win32") {
    const local = absoluteEnv(input.env, "LOCALAPPDATA", api);
    return {
      ok: true,
      path: api.join(local ?? api.join(input.homedir, "AppData", "Local"), APP_FOLDER),
    };
  }
  if (input.platform === "darwin") {
    return {
      ok: true,
      path: api.join(input.homedir, "Library", "Application Support", APP_FOLDER),
    };
  }
  const xdg = absoluteEnv(input.env, "XDG_DATA_HOME", api);
  return {
    ok: true,
    path: api.join(xdg ?? api.join(input.homedir, ".local", "share"), APP_FOLDER),
  };
}
