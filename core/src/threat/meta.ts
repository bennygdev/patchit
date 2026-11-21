import { z } from "zod";

const validators = {
  etag: z.string().max(512).nullable().default(null),
  lastModified: z.string().max(128).nullable().default(null),
};

// DESIGN.md §7.1 and §7.2: the meta files beside each cached download
export const kevMetaSchema = z.object({
  schema: z.literal(1),
  fetchedAt: z.iso.datetime(),
  ...validators,
});

export const epssMetaSchema = z.object({
  schema: z.literal(1),
  fetchedAt: z.iso.datetime(),
  scoreDate: z.iso.datetime({ offset: true }),
  modelVersion: z.string().max(64),
  ...validators,
});

export type KevMeta = z.infer<typeof kevMetaSchema>;
export type EpssMeta = z.infer<typeof epssMetaSchema>;
export type Validators = { etag: string | null; lastModified: string | null };
