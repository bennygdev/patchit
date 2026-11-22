import {
  AI_PAYLOAD_MAX_CHARS,
  aiBaseUrl,
  explanation,
  explanationOutput,
  explanationState,
  modelId,
} from "@patchit/core/api/ai";
import { isoTime, providerId, unitId } from "@patchit/core/api/common";
import { apiErrorBody } from "@patchit/core/api/errors";
import { type BaselineFile, baselineFile } from "@patchit/core/findings/baseline";
import {
  EMPTY_TRIAGE,
  TRIAGE_SCHEMA,
  type TriageFile,
  triageFile,
} from "@patchit/core/findings/triage";
import { z } from "zod";
import {
  type FileSpec,
  type ReadResult,
  readJson,
  SCHEMA_VERSION,
  type StoreContext,
  type UpdateResult,
  updateJson,
  type WriteResult,
  writeJson,
} from "./json-file.ts";
import { type RepoFileName, repoFileRel } from "./layout.ts";
import { repoExists, repoKey } from "./repos.ts";

const hash = z.string().regex(/^[0-9a-f]{64}$/);

// DESIGN.md §10.10 and §12.3: each explanation keeps the exact payload that was sent
export const storedExplanation = z.strictObject({
  inputHash: hash,
  provider: providerId,
  model: modelId,
  baseUrl: aiBaseUrl,
  trainsOnInput: z.boolean(),
  createdAt: isoTime,
  state: explanationState,
  output: explanationOutput.nullable(),
  declined: explanation.shape.declined,
  error: apiErrorBody.nullable(),
  sentSystemPromptVersion: z.int().positive(),
  sentPayload: z.string().min(1).max(AI_PAYLOAD_MAX_CHARS),
});
export type StoredExplanation = z.infer<typeof storedExplanation>;

export const explanationsFile = z.strictObject({
  schema: z.literal(1),
  units: z.record(unitId, storedExplanation),
});
export type ExplanationsFile = z.infer<typeof explanationsFile>;

export const EMPTY_EXPLANATIONS: ExplanationsFile = { schema: 1, units: {} };

// A file that belongs to one repository: read freely, written only while the repository exists
export type RepoScoped<T> = {
  get(repoId: string): Promise<ReadResult<T>>;
  put(repoId: string, value: T): Promise<WriteResult>;
  update(repoId: string, change: (current: T | null) => T | null): Promise<UpdateResult<T>>;
};

function repoScoped<T>(
  ctx: StoreContext,
  name: RepoFileName,
  schema: z.ZodType<T>,
  version = SCHEMA_VERSION,
): RepoScoped<T> {
  const specFor = (repoId: string): FileSpec<T> | null => {
    const rel = repoFileRel(repoId, name);
    return rel === null ? null : { rel, schema, version };
  };
  const guarded = async <R>(
    repoId: string,
    task: (spec: FileSpec<T>) => Promise<R>,
  ): Promise<R | { ok: false; reason: "invalid_id" | "not_found" }> => {
    const spec = specFor(repoId);
    if (spec === null) return { ok: false, reason: "invalid_id" };
    return ctx.queue.run(repoKey(repoId), async () => {
      if (!(await repoExists(ctx, repoId))) return { ok: false, reason: "not_found" } as const;
      return task(spec);
    });
  };
  return {
    async get(repoId) {
      const spec = specFor(repoId);
      return spec === null ? { kind: "missing" } : readJson(ctx, spec);
    },
    put: (repoId, value) => guarded(repoId, (spec) => writeJson(ctx, spec, value)),
    update: (repoId, change) => guarded(repoId, (spec) => updateJson(ctx, spec, change)),
  };
}

export type ExplanationRepo = RepoScoped<ExplanationsFile> & {
  getUnit(repoId: string, unit: string): Promise<StoredExplanation | null>;
  putUnit(repoId: string, unit: string, value: StoredExplanation): Promise<WriteResult>;
};

export function baselinesRepo(ctx: StoreContext): RepoScoped<BaselineFile> {
  return repoScoped(ctx, "baseline.json", baselineFile);
}

export function triageRepo(ctx: StoreContext): RepoScoped<TriageFile> & {
  getOrEmpty(repoId: string): Promise<TriageFile>;
} {
  const repo = repoScoped(ctx, "triage.json", triageFile, TRIAGE_SCHEMA);
  return {
    ...repo,
    // A missing or bad triage file reads as empty; the bad one stays reported in doctor
    async getOrEmpty(repoId) {
      const read = await repo.get(repoId);
      return read.kind === "ok" ? read.value : EMPTY_TRIAGE;
    },
  };
}

export function explanationsRepo(ctx: StoreContext): ExplanationRepo {
  const repo = repoScoped(ctx, "explanations.json", explanationsFile);
  return {
    ...repo,
    async getUnit(repoId, unit) {
      const read = await repo.get(repoId);
      if (read.kind !== "ok" || !Object.hasOwn(read.value.units, unit)) return null;
      return read.value.units[unit] ?? null;
    },
    async putUnit(repoId, unit, value) {
      if (!unitId.safeParse(unit).success) return { ok: false, reason: "invalid_id" };
      const written = await repo.update(repoId, (current) => {
        const file = current ?? EMPTY_EXPLANATIONS;
        return { ...file, units: { ...file.units, [unit]: value } };
      });
      return written.ok ? { ok: true } : written;
    },
  };
}
