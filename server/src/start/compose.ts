import { appInfoRoute } from "../http/app-info.ts";
import type { ApiRoute } from "../http/routes.ts";
import { aiRoutes } from "../routes/ai.ts";
import { doctorRoutes } from "../routes/doctor.ts";
import { exportRoutes } from "../routes/export.ts";
import { findingRoutes } from "../routes/findings.ts";
import { githubRoutes } from "../routes/github.ts";
import { keyRoutes } from "../routes/keys.ts";
import { promptRoutes } from "../routes/prompts.ts";
import { repoRoutes } from "../routes/repos.ts";
import { scanRoutes } from "../routes/scans.ts";
import { settingsRoutes } from "../routes/settings.ts";
import { triageRoutes } from "../routes/triage.ts";
import { uploadRoutes } from "../routes/uploads.ts";
import type { Services } from "../services/services.ts";

// DESIGN.md §16: every route of the contract; each inherits §13's rules from the app's guards
export function composeRoutes(s: Services): ApiRoute[] {
  return [
    appInfoRoute({
      version: s.version,
      mode: s.mode,
      platform: s.platform,
      features: async () => ({
        githubApp: s.github.app() !== null,
        keychain: s.keychain,
        history: s.git !== null,
      }),
    }),
    ...githubRoutes(s),
    ...repoRoutes(s),
    ...uploadRoutes(s),
    ...scanRoutes(s),
    ...findingRoutes(s),
    ...triageRoutes(s),
    ...promptRoutes(s),
    ...aiRoutes(s),
    ...settingsRoutes(s),
    ...keyRoutes(s),
    ...doctorRoutes(s),
    ...exportRoutes(s),
  ];
}
