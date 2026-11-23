import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type AtomicFs, DIR_MODE, errCode, writeFileAtomic } from "@patchit/core/fs/atomic-write";
import type { z } from "zod";
import { inRoot } from "./layout.ts";
import type { Problems } from "./problems.ts";
import type { KeyedQueue } from "./queue.ts";

export const SCHEMA_VERSION = 1;

export type StoreContext = {
  root: string;
  now: () => Date;
  problems: Problems;
  queue: KeyedQueue;
  fs: AtomicFs;
};

// One file: where it lives, its schema, and any check zod can't make (IDs matching the path)
export type FileSpec<T> = {
  rel: string;
  schema: z.ZodType<T>;
  check?: (value: T) => string | null;
  // The newest schema this patchit writes for the file; a higher one is a newer patchit's
  version?: number;
};

export type ReadResult<T> =
  | { kind: "ok"; value: T }
  | { kind: "missing" }
  | { kind: "corrupt"; path: string; problem: string }
  | { kind: "newer"; path: string; schema: number };

export type WriteError = "invalid_id" | "not_found" | "newer_file";
export type WriteResult = { ok: true } | { ok: false; reason: WriteError };
export type UpdateResult<T> = { ok: true; value: T | null } | { ok: false; reason: WriteError };

function absolute(ctx: StoreContext, rel: string): string {
  const abs = inRoot(ctx.root, rel);
  if (abs === null) throw new Error(`A store path left the data folder: ${rel}`);
  return abs;
}

function newerSchema(json: unknown, version: number): number | null {
  if (typeof json !== "object" || json === null || !("schema" in json)) return null;
  const { schema } = json;
  return typeof schema === "number" && Number.isInteger(schema) && schema > version ? schema : null;
}

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return "doesn't match its schema";
  const where = issue.path.length > 0 ? issue.path.join(".") : "the file";
  return `${where}: ${issue.message}`;
}

function corrupt<T>(ctx: StoreContext, abs: string, rel: string, problem: string): ReadResult<T> {
  ctx.problems.reportCorrupt(abs, rel, ctx.now().toISOString());
  return { kind: "corrupt", path: rel, problem };
}

// DESIGN.md §12.5: zod on every read; a bad file is a result, never a crash
export async function readJson<T>(ctx: StoreContext, spec: FileSpec<T>): Promise<ReadResult<T>> {
  const abs = absolute(ctx, spec.rel);
  let text: string;
  try {
    text = await readFile(abs, "utf8");
  } catch (err) {
    const code = errCode(err);
    if (code === "ENOENT") return { kind: "missing" };
    return corrupt(ctx, abs, spec.rel, `couldn't be read (${code ?? "unknown error"})`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return corrupt(ctx, abs, spec.rel, "isn't valid JSON");
  }
  const newer = newerSchema(json, spec.version ?? SCHEMA_VERSION);
  if (newer !== null) {
    ctx.problems.reportNewer(spec.rel, newer);
    return { kind: "newer", path: spec.rel, schema: newer };
  }
  const parsed = spec.schema.safeParse(json);
  if (!parsed.success) return corrupt(ctx, abs, spec.rel, firstIssue(parsed.error));
  const problem = spec.check?.(parsed.data) ?? null;
  if (problem !== null) return corrupt(ctx, abs, spec.rel, problem);
  return { kind: "ok", value: parsed.data };
}

// A value that fails its own schema is a bug in the caller; the message names fields, not values
function validated<T>(spec: FileSpec<T>, value: T): T {
  const parsed = spec.schema.safeParse(value);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
    throw new Error(`Refused to write ${spec.rel}: invalid ${fields}`);
  }
  const problem = spec.check?.(parsed.data) ?? null;
  if (problem !== null) throw new Error(`Refused to write ${spec.rel}: ${problem}`);
  return parsed.data;
}

async function commit<T>(
  ctx: StoreContext,
  spec: FileSpec<T>,
  current: ReadResult<T>,
  value: T,
): Promise<{ ok: true; value: T } | { ok: false; reason: WriteError }> {
  const data = validated(spec, value);
  // A newer patchit's file is never overwritten; a corrupt one is moved aside first
  if (current.kind === "newer") return { ok: false, reason: "newer_file" };
  const abs = absolute(ctx, spec.rel);
  if (current.kind === "corrupt") await ctx.problems.moveAside(abs, ctx.fs);
  await mkdir(dirname(abs), { recursive: true, mode: DIR_MODE });
  await writeFileAtomic(abs, `${JSON.stringify(data, null, 2)}\n`, ctx.fs);
  return { ok: true, value: data };
}

export async function writeJson<T>(
  ctx: StoreContext,
  spec: FileSpec<T>,
  value: T,
): Promise<WriteResult> {
  const written = await commit(ctx, spec, await readJson(ctx, spec), value);
  return written.ok ? { ok: true } : written;
}

// The function gets the current value (null when missing or corrupt) and returns null to skip
export async function updateJson<T>(
  ctx: StoreContext,
  spec: FileSpec<T>,
  change: (current: T | null) => T | null,
): Promise<UpdateResult<T>> {
  const current = await readJson(ctx, spec);
  if (current.kind === "newer") return { ok: false, reason: "newer_file" };
  const next = change(current.kind === "ok" ? current.value : null);
  if (next === null) return { ok: true, value: current.kind === "ok" ? current.value : null };
  return commit(ctx, spec, current, next);
}
