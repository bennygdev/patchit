import { z } from "zod";
import { unitId } from "./common.ts";

// DESIGN.md §9.2 and §9.9 (defaults)
export const PROMPT_MAX_CHARS = 60_000;
export const BATCH_UNITS_PER_PART = 20;
export const BATCH_PART_MAX_CHARS = 120_000;
export const MAX_BATCH_UNITS = 1000;

// GET /api/repos/:repoId/prompts/:unitId
export const promptResponse = z.strictObject({
  unitId,
  markdown: z.string().min(1).max(PROMPT_MAX_CHARS),
  findingCount: z.int().positive(),
  cut: z.array(z.string().min(1).max(300)),
});
export type PromptResponse = z.infer<typeof promptResponse>;

// POST /api/repos/:repoId/prompts/batch
export const batchPromptRequest = z.union([
  z.strictObject({ unitIds: z.array(unitId).min(1).max(MAX_BATCH_UNITS) }),
  z.strictObject({ all: z.literal(true) }),
]);
export type BatchPromptRequest = z.infer<typeof batchPromptRequest>;

export const batchPromptResponse = z.strictObject({
  parts: z.array(
    z.strictObject({
      index: z.int().min(0),
      unitIds: z.array(unitId).min(1).max(BATCH_UNITS_PER_PART),
      markdown: z.string().min(1).max(BATCH_PART_MAX_CHARS),
    }),
  ),
  unitCount: z.int().min(0),
});
export type BatchPromptResponse = z.infer<typeof batchPromptResponse>;
