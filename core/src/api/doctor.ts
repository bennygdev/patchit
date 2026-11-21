import { z } from "zod";
import {
  catalogVersion,
  isoDate,
  isoTime,
  modelVersion,
  runMode,
  scannerTool,
  uuid,
} from "./common.ts";
import { apiErrorBody } from "./errors.ts";

const threatState = z.enum(["fresh", "stale", "missing", "error"]);
const shortText = z.string().min(1).max(500);

// GET /api/doctor (DESIGN.md §16.16)
export const doctor = z.strictObject({
  platform: z.string().min(1).max(50),
  mode: runMode,
  version: z.string().min(1).max(50),
  scanners: z.array(
    z.strictObject({
      tool: scannerTool,
      version: z.string().min(1).max(50),
      state: z.enum(["ok", "not_installed", "installing", "not_available", "changed", "failed"]),
      message: shortText.nullable(),
    }),
  ),
  git: z.strictObject({ found: z.boolean(), version: z.string().min(1).max(50).nullable() }),
  threat: z.strictObject({
    kev: z.strictObject({
      state: threatState,
      fetchedAt: isoTime.nullable(),
      catalogVersion: catalogVersion.nullable(),
      error: shortText.nullable(),
    }),
    epss: z.strictObject({
      state: threatState,
      fetchedAt: isoTime.nullable(),
      scoreDate: isoDate.nullable(),
      modelVersion: modelVersion.nullable(),
      error: shortText.nullable(),
    }),
    osvOffline: z.strictObject({ downloadedAt: isoTime.nullable() }),
  }),
  dataDir: z.string().min(1).max(4096),
  keyStore: z.strictObject({
    backend: z.enum(["keychain", "env_and_memory"]),
    available: z.boolean(),
    message: shortText.nullable(),
  }),
  corruptFiles: z.array(
    z.strictObject({
      path: z.string().min(1).max(1024),
      movedTo: z.string().min(1).max(1024).nullable(),
      at: isoTime,
    }),
  ),
  // Files a newer patchit wrote: read as missing and never overwritten (DESIGN.md §12.5)
  newerFiles: z
    .array(z.strictObject({ path: z.string().min(1).max(1024), schema: z.int().positive() }))
    .optional(),
});
export type Doctor = z.infer<typeof doctor>;

// POST /api/doctor/install
export const installRequest = z.strictObject({ reinstall: z.boolean() });
export type InstallRequest = z.infer<typeof installRequest>;

// GET /api/daily
export const dailyStatus = z.strictObject({
  enabled: z.boolean(),
  running: z.boolean(),
  lastRunAt: isoTime.nullable(),
  nextRunAt: isoTime.nullable(),
  lastResult: z.array(
    z.strictObject({
      repoId: uuid,
      ok: z.boolean(),
      scanId: uuid.nullable(),
      error: apiErrorBody.nullable(),
    }),
  ),
});
export type DailyStatus = z.infer<typeof dailyStatus>;
