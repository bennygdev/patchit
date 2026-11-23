import type {
  AdvisoryRecord,
  FindingDetail,
  FindingEvidence,
} from "@patchit/core/api/finding-detail";
import { MAX_HISTORY_POINTS } from "@patchit/core/api/finding-detail";
import { finishedScans } from "@patchit/core/findings/baseline";
import type { EvaluatedFinding } from "@patchit/core/findings/evaluate";
import { createMatchIndex } from "@patchit/core/findings/match";
import type { StoredFinding } from "@patchit/core/findings/schema";
import { emptyUnit } from "@patchit/core/findings/units";
import { toFindingView } from "@patchit/core/findings/view";
import { cleanLines } from "@patchit/core/prompts/clean";
import { isSecretFile } from "@patchit/core/prompts/excerpts";
import { own } from "@patchit/core/prompts/inputs";
import { safeValue } from "@patchit/core/prompts/values";
import type { ScanFile } from "../store/scan-file.ts";
import type { RepoData, ScanRead } from "./reads.ts";
import { unitViewOf } from "./views.ts";

const ZIZMOR_AUDITS = "https://docs.zizmor.sh/audits/#";

function evidenceOf(f: StoredFinding): FindingEvidence {
  switch (f.kind) {
    case "package":
      return { lockfiles: [f.location.path] };
    case "secret":
      return { redactedMatch: f.secret.redactedMatch };
    case "workflow": {
      const { path, line, endLine } = f.location;
      return {
        locations: [{ path, line, endLine, annotation: f.workflow.annotation }],
        docsUrl: `${ZIZMOR_AUDITS}${encodeURIComponent(f.workflow.ruleId)}`,
      };
    }
  }
}

function advisoriesOf(f: StoredFinding, scan: ScanFile): AdvisoryRecord[] {
  const records: AdvisoryRecord[] = [];
  for (const id of new Set(f.ids)) {
    const record = own(scan.advisories, id);
    if (record !== undefined && !records.includes(record)) records.push(record);
  }
  return records;
}

// DESIGN.md §10.4 step 3 and §9.8, again at read time: every secret's own lines replaced whole
function excerptOf(f: StoredFinding, scan: ScanFile): FindingDetail["excerpt"] {
  const { path, line } = f.location;
  if (f.kind === "package" || line === null || isSecretFile(path)) return null;
  const stored = own(scan.excerpts, f.fingerprint);
  if (stored === undefined || !("ranges" in stored)) return null;
  const range =
    stored.ranges.find((r) => r.startLine <= line && line <= r.endLine) ?? stored.ranges[0];
  if (range === undefined) return null;
  const lines = cleanLines(range.text.split("\n")).slice(0, range.endLine - range.startLine + 1);
  for (const other of scan.findings) {
    if (other.secret === null || other.location.path !== path || other.location.line === null) {
      continue;
    }
    const from = other.location.line;
    const to = Math.max(from, other.location.endLine ?? from);
    const marker = `[REDACTED:${safeValue("rule", other.secret.ruleId) ?? "secret"}]`;
    for (let n = from; n <= to; n++) {
      const i = n - range.startLine;
      if (i >= 0 && i < lines.length) lines[i] = marker;
    }
  }
  return {
    path,
    startLine: range.startLine,
    endLine: range.startLine + lines.length - 1,
    text: lines.join("\n"),
  };
}

// Whether each finished scan saw it, oldest first, the last 50
function historyOf(f: StoredFinding, data: RepoData): FindingDetail["history"] {
  const points: FindingDetail["history"] = [];
  for (const ref of finishedScans(data.scans)) {
    const scan = data.scans.find((s) => s.id === ref.id);
    if (scan === undefined) continue;
    const seen = createMatchIndex(scan.findings).best(f);
    points.push({
      scanId: scan.id,
      at: scan.finishedAt ?? scan.startedAt,
      observed: !!seen?.observed,
    });
  }
  return points.slice(-MAX_HISTORY_POINTS);
}

// DESIGN.md §16.11: a finding outside the Open tab gets its unit with no open findings
export function findingDetailOf(
  e: EvaluatedFinding,
  data: RepoData,
  read: ScanRead,
): FindingDetail {
  const f = e.finding;
  const unit =
    e.tab === "open"
      ? (read.read.units.find((u) => u.unitId === e.unitId) ?? emptyUnit(f))
      : emptyUnit(f);
  const explanation = read.explanations.get(e.unitId) ?? null;
  return {
    ...toFindingView(e),
    advisories: advisoriesOf(f, read.scan),
    evidence: evidenceOf(f),
    excerpt: excerptOf(f, read.scan),
    history: historyOf(f, data),
    unit: unitViewOf(unit, read.scan, explanation),
    explanation,
  };
}
