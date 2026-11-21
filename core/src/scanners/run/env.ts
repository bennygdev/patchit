import { posix, win32 } from "node:path";

export type EnvProfile =
  | { readonly kind: "osv-scanner"; readonly osvCacheDir: string }
  | { readonly kind: "betterleaks"; readonly gitHistory: boolean }
  | { readonly kind: "zizmor" }
  | { readonly kind: "git"; readonly githubToken: string | null };

export type EnvDirs = { readonly home: string; readonly tmp: string };

const GITHUB_EXTRAHEADER_KEY = "http.https://github.com/.extraheader";

export function readParentVar(
  parent: NodeJS.ProcessEnv,
  name: string,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== "win32") return parent[name];
  const wanted = name.toUpperCase();
  const key = Object.keys(parent).find((candidate) => candidate.toUpperCase() === wanted);
  return key === undefined ? undefined : parent[key];
}

export function systemRootOf(parent: NodeJS.ProcessEnv, platform: NodeJS.Platform): string | null {
  if (platform !== "win32") return null;
  const value = readParentVar(parent, "SystemRoot", platform);
  return value !== undefined && win32.isAbsolute(value) ? value : null;
}

// DESIGN.md §5.2: the child's environment is built from nothing, never copied from the parent.
export function buildChildEnv(
  profile: EnvProfile,
  dirs: EnvDirs,
  parent: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Record<string, string> {
  const env: Record<string, string> = {};
  const copy = (name: string) => {
    const value = readParentVar(parent, name, platform);
    if (value !== undefined) env[name] = value;
  };

  copy("PATH");
  if (platform === "win32") {
    for (const name of ["PATHEXT", "SystemRoot", "SystemDrive", "windir"]) copy(name);
    env.USERPROFILE = dirs.home;
    env.TEMP = dirs.tmp;
    env.TMP = dirs.tmp;
    Object.assign(env, windowsNeutralVars(dirs.home));
  } else {
    env.HOME = dirs.home;
    env.TMPDIR = dirs.tmp;
  }
  env.NO_COLOR = "1";
  Object.assign(env, profileVars(profile, platform));
  return env;
}

// libuv copies these from the parent when a child's env lacks them, so each is set here.
function windowsNeutralVars(home: string): Record<string, string> {
  const drive = win32.parse(home).root.replace(/\\$/, "");
  return {
    HOMEDRIVE: drive,
    HOMEPATH: home.slice(drive.length),
    LOGONSERVER: "",
    USERDOMAIN: "",
    USERNAME: "",
  };
}

function profileVars(profile: EnvProfile, platform: NodeJS.Platform): Record<string, string> {
  switch (profile.kind) {
    case "osv-scanner": {
      const isAbsolute = platform === "win32" ? win32.isAbsolute : posix.isAbsolute;
      if (!isAbsolute(profile.osvCacheDir)) throw new Error("osvCacheDir must be absolute");
      return { OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: profile.osvCacheDir };
    }
    case "betterleaks":
      return profile.gitHistory ? gitIsolationVars() : {};
    case "zizmor":
      return {};
    case "git":
      return { ...gitIsolationVars(), ...githubTokenVars(profile.githubToken) };
  }
}

// DESIGN.md §5.10: git and Betterleaks' history lane only; /dev/null works on Windows too
function gitIsolationVars(): Record<string, string> {
  return { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
}

// DESIGN.md §6.6: the token rides in the env as an extraheader, never in arguments
function githubTokenVars(token: string | null): Record<string, string> {
  if (token === null) return {};
  if (token.length === 0) throw new Error("githubToken must not be empty");
  const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
  return {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: GITHUB_EXTRAHEADER_KEY,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
  };
}
