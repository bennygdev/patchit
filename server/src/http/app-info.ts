import type { AppInfo } from "@patchit/core/api/app";
import type { RunMode } from "@patchit/core/api/common";
import { type ApiRoute, noParams, noQuery, readRoute } from "./routes.ts";

export type AppInfoDeps = {
  readonly version: string;
  readonly mode: RunMode;
  readonly platform: string;
  readonly features: () => Promise<AppInfo["features"]>;
};

// DESIGN.md §16.5: GET /api/app
export function appInfoRoute(deps: AppInfoDeps): ApiRoute {
  return readRoute({
    method: "GET",
    path: "/api/app",
    params: noParams,
    query: noQuery,
    handle: async ({ c }) => {
      const info: AppInfo = {
        version: deps.version,
        mode: deps.mode,
        platform: deps.platform,
        localRoots: deps.mode === "docker" ? ["/src"] : null,
        features: await deps.features(),
      };
      return c.json(info);
    },
  });
}
