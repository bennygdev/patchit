import type { Explanation } from "../api/ai.ts";
import type { RepoSummary } from "../api/repos.ts";
import type { ScanDetail } from "../api/scans.ts";
import type { ReadResult } from "../findings/evaluate.ts";

export const EXPORT_FORMATS = ["json", "sarif"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

// What the export route has in hand: the saved scan, read with today's threat data and triage
export type ExportInput = {
  patchitVersion: string;
  generatedAt: Date;
  repo: RepoSummary;
  scan: ScanDetail;
  read: ReadResult;
  explanations: ReadonlyMap<string, Explanation>;
};

export type ExportFile = {
  filename: string;
  contentType: string;
  contentDisposition: string;
  body: string;
  notes: string[];
};
