import type { AppInfo } from "@patchit/core/api/app";
import type { RunMode } from "@patchit/core/api/common";
import { resolveApp } from "@patchit/core/github/app";
import { KEYCHAIN_SERVICE } from "@patchit/core/keys/names";
import { openOsKeychain } from "@patchit/core/keys/os-keychain";
import { createNet, type Net } from "@patchit/core/net/client";
import { findGit } from "@patchit/core/scanners/run/git";
import { appInfoRoute } from "../http/app-info.ts";
import type { ApiRoute } from "../http/routes.ts";
import { PATCHIT_VERSION } from "../version.ts";
import type { StartOptions } from "./options.ts";

// What route factories are given; each area's services join here as they're built
export type Services = {
  readonly version: string;
  readonly mode: RunMode;
  readonly platform: NodeJS.Platform;
  // DESIGN.md §17.1: the one outgoing client, told the run mode for host.docker.internal
  readonly net: Net;
};

export function createServices(options: StartOptions): Services {
  const version = PATCHIT_VERSION;
  const net = createNet({ version, fetch: globalThis.fetch, mode: options.mode });
  return { version, mode: options.mode, platform: process.platform, net };
}

export async function composeRoutes(services: Services): Promise<readonly ApiRoute[]> {
  const git = await findGit();
  const keychain =
    services.mode === "npx" &&
    (await openOsKeychain({ service: KEYCHAIN_SERVICE, platform: services.platform })) !== null;
  // DESIGN.md §11.4: with no client ID in settings, the project's own app decides
  const features = async (): Promise<AppInfo["features"]> => ({
    githubApp: resolveApp({ clientId: null, appSlug: null }) !== null,
    keychain,
    history: git !== null,
  });
  return [appInfoRoute({ ...services, features })];
}
