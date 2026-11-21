import { z } from "zod";
import { runMode } from "./common.ts";

// GET /?token=: 32 random bytes as base64url (DESIGN.md §13.5)
export const launchQuery = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type LaunchQuery = z.infer<typeof launchQuery>;

// GET /api/app
export const appInfo = z.strictObject({
  version: z.string().min(1).max(50),
  mode: runMode,
  platform: z.string().min(1).max(50),
  localRoots: z.array(z.string().min(1).max(4096)).nullable(),
  features: z.strictObject({
    githubApp: z.boolean(),
    keychain: z.boolean(),
    history: z.boolean(),
  }),
});
export type AppInfo = z.infer<typeof appInfo>;
