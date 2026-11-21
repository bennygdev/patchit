import { isoTime } from "@patchit/core/api/common";
import { dailyStatus } from "@patchit/core/api/doctor";
import { z } from "zod";
import {
  type FileSpec,
  type ReadResult,
  readJson,
  type StoreContext,
  type UpdateResult,
  updateJson,
  type WriteResult,
  writeJson,
} from "./json-file.ts";
import { DAILY_FILE, OSV_DOWNLOAD_FILE } from "./layout.ts";

// DESIGN.md §14: the last daily run and its result per repository
export const dailyFile = z.strictObject({
  schema: z.literal(1),
  lastRunAt: isoTime.nullable(),
  nextRunAt: isoTime.nullable(),
  lastResult: dailyStatus.shape.lastResult,
});
export type DailyFile = z.infer<typeof dailyFile>;

// DESIGN.md §12.2: the last successful download of OSV's offline databases
export const osvDownloadFile = z.strictObject({ schema: z.literal(1), downloadedAt: isoTime });
export type OsvDownloadFile = z.infer<typeof osvDownloadFile>;

export type SingleFile<T> = {
  get(): Promise<ReadResult<T>>;
  put(value: T): Promise<WriteResult>;
  update(change: (current: T | null) => T | null): Promise<UpdateResult<T>>;
};

export function singleFile<T>(ctx: StoreContext, spec: FileSpec<T>): SingleFile<T> {
  const run = <R>(task: () => Promise<R>): Promise<R> => ctx.queue.run(spec.rel, task);
  return {
    get: () => readJson(ctx, spec),
    put: (value) => run(() => writeJson(ctx, spec, value)),
    update: (change) => run(() => updateJson(ctx, spec, change)),
  };
}

export function dailyRepo(ctx: StoreContext): SingleFile<DailyFile> {
  return singleFile(ctx, { rel: DAILY_FILE, schema: dailyFile });
}

export function osvDownloadRepo(ctx: StoreContext): SingleFile<OsvDownloadFile> {
  return singleFile(ctx, { rel: OSV_DOWNLOAD_FILE, schema: osvDownloadFile });
}
