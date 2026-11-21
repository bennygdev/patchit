import { statSync } from "node:fs";
import { chmod, mkdir } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";
import type { PlatformName } from "@patchit/core/scanners/install/pins";
import { errored, type Outcome, ok, refused, shortHash } from "./checks.ts";
import { obtainFile } from "./files.ts";
import { printable, type Run } from "./process.ts";
import { compareVersions } from "./select.ts";
import { GH_MIN_VERSION, type VerifierPin, verifierUrl } from "./verifier-pins.ts";

export type VerifierFetch = {
  readonly download: typeof fetch;
  readonly dir: string;
  readonly cacheDirs: readonly string[];
};

// DESIGN.md §4.7: a verifier runs only after its own pinned size and SHA-256 check out
export async function fetchVerifier(
  pin: VerifierPin,
  platform: PlatformName | null,
  deps: VerifierFetch,
): Promise<Outcome<string>> {
  const binary = platform === null ? undefined : pin.platforms[platform];
  if (binary === undefined) {
    return errored("verifier", `${pin.name} ${pin.version} is not pinned for this platform.`);
  }
  await mkdir(deps.dir, { recursive: true, mode: 0o700 });
  const got = await obtainFile({
    download: deps.download,
    url: verifierUrl(pin, binary),
    name: binary.asset,
    size: binary.size,
    expectedSha256: binary.sha256,
    dir: deps.dir,
    cacheDirs: deps.cacheDirs,
  });
  if (!got.ok) return { ...got, check: "verifier" };
  if (got.value.sha256 !== binary.sha256) {
    const message = `${binary.asset} doesn't match its pinned SHA-256 (got ${shortHash(got.value.sha256)}, pinned ${shortHash(binary.sha256)}).`;
    return refused("verifier", message);
  }
  if (process.platform !== "win32") await chmod(got.value.path, 0o700);
  return ok(got.value.path);
}

export const GH_FILE_NAME = process.platform === "win32" ? "gh.exe" : "gh";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Only absolute PATH entries, so a gh in the current folder is never picked up
export function findGh(pathValue: string | undefined, exists = isFile): string | null {
  for (const dir of (pathValue ?? "").split(delimiter)) {
    if (dir === "" || !isAbsolute(dir)) continue;
    const candidate = join(dir, GH_FILE_NAME);
    if (exists(candidate)) return candidate;
  }
  return null;
}

export function parseGhVersion(output: string): readonly [number, number, number] | null {
  const match = /^gh version (\d+)\.(\d+)\.(\d+)/m.exec(output);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export async function checkGh(
  run: Run,
  gh: string,
  env: Readonly<Record<string, string>>,
  cwd: string,
): Promise<Outcome<string>> {
  const result = await run({ command: gh, args: ["--version"], env, cwd, timeoutMs: 30_000 });
  if (!result.ok || result.code !== 0) {
    return errored(
      "verifier",
      `Couldn't run gh --version; install GitHub CLI or pass --gh <path>.`,
    );
  }
  const version = parseGhVersion(result.stdout);
  const minimum = GH_MIN_VERSION.join(".");
  if (version === null) {
    return errored(
      "verifier",
      `gh --version printed no version: ${printable(result.stdout, []).slice(0, 80)}`,
    );
  }
  if (compareVersions(version, GH_MIN_VERSION) < 0) {
    return errored(
      "verifier",
      `gh ${version.join(".")} is too old; gh attestation verify needs ${minimum} or later.`,
    );
  }
  return ok(version.join("."));
}
