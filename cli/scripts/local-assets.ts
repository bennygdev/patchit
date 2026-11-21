import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type { PlatformName } from "../../core/src/scanners/install/pins.ts";

// BuildKit's TARGETARCH names, mapped to the Linux platforms in pins.json (glibc builds)
const DOCKER_ARCH: Readonly<Record<string, PlatformName>> = {
  amd64: "linux-x64",
  arm64: "linux-arm64",
};

export function dockerPlatform(arch: string): PlatformName | null {
  return Object.hasOwn(DOCKER_ARCH, arch) ? (DOCKER_ARCH[arch] ?? null) : null;
}

// The same rule pins.json applies to asset names, so a name can't leave the folder
const ASSET_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function assetName(input: string | URL | Request): string | null {
  const url = new URL(input instanceof Request ? input.url : input);
  const name = url.pathname.split("/").at(-1) ?? "";
  return ASSET_NAME.test(name) ? name : null;
}

// Serves <dir>/<asset> when it's a regular file, else downloads; the installer checks both alike
export function localAssetFetch(
  dir: string,
  fallback: typeof fetch,
  log: (line: string) => void,
): typeof fetch {
  return async (input, init) => {
    const name = assetName(input);
    const file = name === null ? null : path.join(dir, name);
    const info = file === null ? null : await lstat(file).catch(() => null);
    if (file === null || info === null || !info.isFile()) return fallback(input, init);
    log(`  ${name} from local assets`);
    const body = Readable.toWeb(createReadStream(file));
    return new Response(body, { status: 200, headers: { "content-length": String(info.size) } });
  };
}
