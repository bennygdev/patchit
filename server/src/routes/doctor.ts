import { emptyBody } from "@patchit/core/api/common";
import { type DailyStatus, installRequest } from "@patchit/core/api/doctor";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import { doctorOf } from "../services/doctor.ts";
import type { Services } from "../services/services.ts";

// DESIGN.md §16.16: doctor, scanner installs, threat data and the daily job
export function doctorRoutes(s: Services): ApiRoute[] {
  return [
    readRoute({
      method: "GET",
      path: "/api/doctor",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) =>
        c.json(
          await doctorOf({
            mode: s.mode,
            version: s.version,
            dataDir: s.dataDir,
            keychain: s.keychain,
            gitFound: s.git !== null,
            gitVersion: s.gitVersion,
            store: s.store,
            threat: s.threat,
            scanners: s.scanners,
          }),
        ),
    }),
    writeRoute({
      method: "POST",
      path: "/api/doctor/install",
      params: noParams,
      query: noQuery,
      body: installRequest,
      handle: async ({ c, body }) => {
        if (!s.scanners.installable) {
          return apiError(
            "invalid_state",
            "The Docker image's scanners are fixed; pull a newer image.",
          );
        }
        // Reinstall removes the binaries a running scan is using
        if (body.reinstall && s.scans.isBusy()) {
          return apiError("scan_in_progress", "Wait for the scan to finish, then reinstall.");
        }
        s.scanners.install(body.reinstall);
        return c.body(null, 202);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/threat/refresh",
      params: noParams,
      query: noQuery,
      body: emptyBody,
      handle: ({ c }) => {
        void s.threat.refresh({ force: true }).catch(() => undefined);
        return c.body(null, 202);
      },
    }),
    readRoute({
      method: "GET",
      path: "/api/daily",
      params: noParams,
      query: noQuery,
      handle: async ({ c }) => {
        const answer: DailyStatus = await s.daily.status();
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/daily/run",
      params: noParams,
      query: noQuery,
      body: emptyBody,
      handle: ({ c }) => {
        void s.daily.runNow().catch(() => undefined);
        return c.body(null, 202);
      },
    }),
  ];
}
