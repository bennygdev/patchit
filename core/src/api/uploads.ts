import { z } from "zod";
import { isoTime, repoPath, skipReason, uuid } from "./common.ts";
import { repoLabel } from "./repos.ts";

// DESIGN.md §6.5, upload column (defaults)
export const UPLOAD_LIMITS = {
  maxFiles: 200_000,
  maxTotalBytes: 2 * 1024 ** 3,
  maxFileBytes: 20 * 1024 ** 2,
  maxBatchBytes: 32 * 1024 ** 2,
  maxDepth: 64,
  maxPathBytes: 1024,
} as const;

// POST /api/uploads
export const createUploadRequest = z.strictObject({
  label: repoLabel,
  fileCount: z.int().min(1).max(UPLOAD_LIMITS.maxFiles),
  totalBytes: z.int().min(0).max(UPLOAD_LIMITS.maxTotalBytes),
  repoId: uuid.optional(),
});
export type CreateUploadRequest = z.infer<typeof createUploadRequest>;

export const uploadLimits = z.strictObject({
  maxFiles: z.int().positive(),
  maxTotalBytes: z.int().positive(),
  maxFileBytes: z.int().positive(),
  maxBatchBytes: z.int().positive(),
  maxDepth: z.int().positive(),
  maxPathBytes: z.int().positive(),
});
export type UploadLimits = z.infer<typeof uploadLimits>;

export const createUploadResponse = z.strictObject({
  uploadId: uuid,
  expiresAt: isoTime,
  limits: uploadLimits,
});
export type CreateUploadResponse = z.infer<typeof createUploadResponse>;

// POST /api/uploads/:uploadId/files; the server checks each path with DESIGN.md §6.4
export const uploadFilesRequest = z.strictObject({
  files: z
    .array(z.strictObject({ path: repoPath, contentBase64: z.base64() }))
    .min(1)
    .max(UPLOAD_LIMITS.maxFiles),
});
export type UploadFilesRequest = z.infer<typeof uploadFilesRequest>;

export const uploadFilesResponse = z.strictObject({
  accepted: z.int().min(0),
  skipped: z.array(z.strictObject({ path: repoPath, reason: skipReason })),
  totals: z.strictObject({ files: z.int().min(0), bytes: z.int().min(0) }),
});
export type UploadFilesResponse = z.infer<typeof uploadFilesResponse>;

// POST /api/uploads/:uploadId/finish: uploads have no history (DESIGN.md §6.2)
export const finishUploadRequest = z.strictObject({ history: z.literal(false) });
export type FinishUploadRequest = z.infer<typeof finishUploadRequest>;

export const finishUploadResponse = z.strictObject({ repoId: uuid, scanId: uuid });
export type FinishUploadResponse = z.infer<typeof finishUploadResponse>;
