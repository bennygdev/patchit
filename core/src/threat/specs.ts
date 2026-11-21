import { type EpssData, parseEpss } from "./epss.ts";
import { type KevData, parseKev } from "./kev.ts";
import { EPSS_URL, KEV_URL } from "./limits.ts";
import { type EpssMeta, epssMetaSchema, type KevMeta, kevMetaSchema } from "./meta.ts";
import type { SourceSpec } from "./source.ts";

// DESIGN.md §12.2: the files in cache/threat/
export const KEV_SPEC: SourceSpec<KevData, KevMeta> = {
  label: "KEV",
  url: KEV_URL,
  rawFile: "kev.json",
  metaFile: "kev.meta.json",
  maxBytes: (limits) => limits.kevMaxBytes,
  parse: async (bytes, limits) => parseKev(bytes, limits),
  metaSchema: kevMetaSchema,
  toMeta: (_data, fetchedAt, validators) => ({ schema: 1, fetchedAt, ...validators }),
};

export const EPSS_SPEC: SourceSpec<EpssData, EpssMeta> = {
  label: "EPSS",
  url: EPSS_URL,
  rawFile: "epss.csv.gz",
  metaFile: "epss.meta.json",
  maxBytes: (limits) => limits.epssMaxGzipBytes,
  parse: parseEpss,
  metaSchema: epssMetaSchema,
  toMeta: (data, fetchedAt, validators) => ({
    schema: 1,
    fetchedAt,
    scoreDate: data.scoreDate,
    modelVersion: data.modelVersion,
    ...validators,
  }),
};
