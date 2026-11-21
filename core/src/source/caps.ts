const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

export type SourceLimits = {
  maxEntries: number;
  maxTotalBytes: number;
  maxDepth: number;
  maxPathBytes: number;
  maxFileBytes: number;
};

export type UploadLimits = SourceLimits & { maxBatchBytes: number };

// DESIGN.md §6.5, all defaults: one file in a tarball is bounded only by the total
export const TARBALL_LIMITS: SourceLimits = {
  maxEntries: 200_000,
  maxTotalBytes: 2 * GiB,
  maxDepth: 64,
  maxPathBytes: 1024,
  maxFileBytes: Infinity,
};

// 20 MiB of base64 is about 26.7 MiB, so it fits one 32 MiB batch; the two change together
export const UPLOAD_LIMITS: UploadLimits = {
  ...TARBALL_LIMITS,
  maxFileBytes: 20 * MiB,
  maxBatchBytes: 32 * MiB,
};

export const MAX_LISTED = 200;
// The API lists paths of at most 1,024 characters (DESIGN.md §16.4); a too_long path can be longer
export const LISTED_PATH_MAX = 1024;
export const UPLOAD_IDLE_MS = 30 * 60 * 1000;
