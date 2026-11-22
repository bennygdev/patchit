import { TITLE_MAX } from "../../api/findings.ts";
import { fingerprintOf, workflowAnchor } from "../../findings/fingerprint.ts";
import { capitalise } from "../../findings/format.ts";
import {
  type ReportedFinding,
  reportedFinding,
  type ZizmorSeverity,
  zizmorSeverity,
} from "../../findings/schema.ts";
import { workflowSeverity } from "../../findings/severity.ts";
import type { ZizmorLocation, ZizmorResult } from "./json.ts";
import { toScanPath } from "./paths.ts";

export const ROUTE_MAX = 1000;
export const ANNOTATION_MAX = 500;
const DOCS_PREFIX = "https://docs.zizmor.sh/";
const DOCS_URL_MAX = 300;

export type WorkflowFinding = Extract<ReportedFinding, { kind: "workflow" }>;

export type LineSpan = { line: number; endLine: number };

export type ZizmorHit = { finding: WorkflowFinding; spans: LineSpan[]; docsUrl: string | null };

export type HitContext = { scanRoot: string; platform: NodeJS.Platform; version: string };

// Route keys are job and step names from the repository: data only, capped for display
export function capped(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const last = cut.charCodeAt(cut.length - 1);
  // Never end on half of a surrogate pair
  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`;
}

function primaryOf(locations: readonly ZizmorLocation[]): ZizmorLocation | undefined {
  return locations.find((l) => l.kind === "Primary") ?? locations[0];
}

function spansIn(result: ZizmorResult, path: string, ctx: HitContext): LineSpan[] {
  const seen = new Map<string, LineSpan>();
  for (const l of result.locations) {
    if (l.path === null || toScanPath(l.path, ctx.scanRoot, ctx.platform) !== path) continue;
    const span = { line: l.line, endLine: l.endLine };
    seen.set(`${span.line}:${span.endLine}`, span);
  }
  return [...seen.values()].sort((a, b) => a.line - b.line || a.endLine - b.endLine);
}

function docsUrl(url: string): string | null {
  return url.startsWith(DOCS_PREFIX) && url.length <= DOCS_URL_MAX ? url : null;
}

// DESIGN.md §3.1, §3.2: a `workflow` finding, or null outside the root; titles are cleaned later
export function toHit(result: ZizmorResult, ctx: HitContext): ZizmorHit | null {
  const primary = primaryOf(result.locations);
  if (primary === undefined || primary.path === null) return null;
  const path = toScanPath(primary.path, ctx.scanRoot, ctx.platform);
  if (path === null) return null;

  const { line, endLine } = primary;
  const anchor = workflowAnchor(primary.route, line);
  const fingerprint = fingerprintOf({ kind: "workflow", ruleId: result.ruleId, path, anchor });
  if (!fingerprint.ok) return null;
  const severity = zizmorSeverity.parse(result.severity.toLowerCase());
  const ruleId = result.ruleId;

  const finding = reportedFinding.safeParse({
    fingerprint: fingerprint.value,
    kind: "workflow",
    lanes: ["zizmor"],
    scanner: { name: "zizmor", version: ctx.version.replace(/^v/, "") },
    primaryId: ruleId,
    ids: [ruleId],
    // zizmor's descriptions are lower-case phrases ("overly broad permissions")
    title: capped(capitalise(result.desc.trim()) || ruleId, TITLE_MAX),
    location: { path, line, endLine },
    package: null,
    secret: null,
    workflow: {
      ruleId,
      severity,
      confidence: result.confidence.toLowerCase(),
      route: primary.route.length > 0 ? capped(anchor, ROUTE_MAX) : null,
      annotation: capped(primary.annotation, ANNOTATION_MAX),
    },
    severity: workflowSeverity(severity),
    threatAtScan: { kev: null, epss: null },
    suppressedInCode: null,
  });
  if (!finding.success || finding.data.kind !== "workflow") return null;
  return { finding: finding.data, spans: spansIn(result, path, ctx), docsUrl: docsUrl(result.url) };
}

const RANK: Record<ZizmorSeverity, number> = {
  unknown: 0,
  informational: 1,
  low: 2,
  medium: 3,
  high: 4,
};

// One route is one finding (DESIGN.md §3.2): the higher severity wins, and both spans are kept
export function mergeHits(hits: readonly ZizmorHit[]): ZizmorHit[] {
  const merged = new Map<string, ZizmorHit>();
  for (const hit of hits) {
    const seen = merged.get(hit.finding.fingerprint);
    if (seen === undefined) {
      merged.set(hit.finding.fingerprint, hit);
      continue;
    }
    const higher = RANK[hit.finding.workflow.severity] > RANK[seen.finding.workflow.severity];
    const base = higher ? hit : seen;
    const spans = new Map(
      [...seen.spans, ...hit.spans].map((s) => [`${s.line}:${s.endLine}`, s] as const),
    );
    const ordered = [...spans.values()].sort((a, b) => a.line - b.line || a.endLine - b.endLine);
    merged.set(hit.finding.fingerprint, { ...base, spans: ordered });
  }
  return [...merged.values()];
}
