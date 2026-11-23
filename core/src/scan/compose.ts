import type { ApiErrorBody } from "../api/errors.ts";
import type { AdvisoryRecord } from "../api/finding-detail.ts";
import type { Target } from "../api/findings.ts";
import type { LaneStatus, ScanData } from "../api/scans.ts";
import type { StoredFinding } from "../findings/schema.ts";
import type { SourceReport } from "../source/scan-root.ts";
import { type ScanResult, type StoredExcerpt, scanResult } from "./result.ts";
import { type ScrubContext, scrubMessage } from "./scrub.ts";
import type { ScanRequest } from "./types.ts";

const NOTE_MAX = 500;

export type ScanHead = {
  request: ScanRequest;
  startedAt: string;
  ref: string | null;
  commit: string | null;
  data: ScanData;
};

export type ScanBody = {
  lanes: LaneStatus[];
  report: SourceReport;
  notes: readonly string[];
  findings: StoredFinding[];
  advisories: Record<string, AdvisoryRecord>;
  excerpts: Record<string, StoredExcerpt>;
  targets: Record<string, Target[]>;
};

const EMPTY_REPORT: SourceReport = {
  repoConfigs: [],
  repoConfigsCount: 0,
  skipped: [],
  skippedCount: 0,
  notes: [],
};

export const emptyBody = (lanes: LaneStatus[] = []): ScanBody => ({
  lanes,
  report: EMPTY_REPORT,
  notes: [],
  findings: [],
  advisories: {},
  excerpts: {},
  targets: {},
});

function storedNotes(notes: readonly string[], scrub: ScrubContext): string[] {
  return [...new Set(notes.map((n) => scrubMessage(n, scrub, NOTE_MAX)))];
}

// DESIGN.md §12.3: checked against the scan file's own schema before it leaves core
export function composeResult(
  head: ScanHead,
  status: "done" | "failed" | "cancelled",
  body: ScanBody,
  error: ApiErrorBody | null,
  finishedAt: string,
  scrub: ScrubContext,
): ScanResult {
  const { request } = head;
  const candidate: ScanResult = {
    id: request.scanId,
    repoId: request.repoId,
    status,
    trigger: request.trigger,
    startedAt: head.startedAt,
    finishedAt,
    source: {
      kind: request.source.kind,
      label: request.source.label,
      ref: head.ref,
      commit: head.commit,
      history: request.history,
    },
    error:
      error === null
        ? null
        : { code: error.code, message: scrubMessage(error.message, scrub, NOTE_MAX) },
    lanes: body.lanes,
    data: head.data,
    repoConfigs: body.report.repoConfigs,
    repoConfigsCount: body.report.repoConfigsCount,
    skipped: body.report.skipped,
    skippedCount: body.report.skippedCount,
    notes: storedNotes([...body.report.notes, ...body.notes], scrub),
    findings: body.findings,
    advisories: body.advisories,
    excerpts: body.excerpts,
    targets: body.targets,
  };
  const checked = scanResult.safeParse(candidate);
  if (checked.success) return checked.data;
  // A pipeline bug: the issue paths are named, never the values
  const where = checked.error.issues.map((i) => i.path.join(".")).join(", ");
  throw new Error(`the scan result doesn't match its schema at: ${where}`);
}
