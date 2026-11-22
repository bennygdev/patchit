import { TITLE_MAX } from "../../api/findings.ts";
import { fingerprintOf, type SecretHit, secretOccurrences } from "../../findings/fingerprint.ts";
import { clip } from "../../findings/format.ts";
import { mergeReported } from "../../findings/lifecycle.ts";
import {
  REDACTED,
  type ReportedFinding,
  reportedFinding,
  type TrackedStatus,
} from "../../findings/schema.ts";
import { secretSeverity } from "../../findings/severity.ts";
import {
  linesToCheck,
  type Suppression,
  type SuppressionTarget,
  suppressionFor,
} from "../../findings/suppressed.ts";
import { stripControl } from "../run/output.ts";
import type { BetterleaksHit } from "./report.ts";
import { secretTitle } from "./title.ts";

const DESCRIPTION_MAX = 300;
const MATCH_MAX = 1000;

// A hit placed in the scan: where it is, and which source (the working tree or a commit) it's from
export type PlacedHit = {
  readonly hit: BetterleaksHit;
  readonly path: string;
  readonly source: string;
};

export type MapContext = {
  readonly lane: "betterleaks" | "betterleaks-history";
  readonly version: string;
  readonly tracked: (path: string) => TrackedStatus;
  // Reads the start lines of one file for the suppression check (working tree only)
  readonly readLines:
    | ((path: string, lines: ReadonlySet<number>) => Promise<Map<number, string>>)
    | null;
};

export type Mapped = {
  readonly findings: ReportedFinding[];
  readonly commitDates: Record<string, string>;
  readonly dropped: number;
};

const lineOf = (n: number): number | null => (n > 0 ? n : null);

// Betterleaks' own redacted match; a very long one is cut to the marker alone, which stays stable
function redactedMatchOf(match: string): string {
  return [...match].length <= MATCH_MAX ? match : REDACTED;
}

function describe(hit: BetterleaksHit): { description: string; title: string } {
  const text = stripControl(hit.description).replace(/\s+/g, " ").trim();
  const description = clip(text === "" ? hit.ruleId : text, DESCRIPTION_MAX);
  return { description, title: clip(secretTitle(text, hit.ruleId), TITLE_MAX) };
}

async function suppressions(
  placed: readonly PlacedHit[],
  ctx: MapContext,
): Promise<(Suppression | null)[]> {
  const read = ctx.readLines;
  const targets: SuppressionTarget[] = placed.map(({ hit, path }) => ({
    kind: "secret",
    lanes: [ctx.lane],
    location: { path, line: lineOf(hit.startLine), endLine: lineOf(hit.endLine) },
    ruleId: hit.ruleId,
  }));
  if (read === null) return targets.map(() => null);
  const wanted = new Map<string, Set<number>>();
  for (const target of targets) {
    const lines = wanted.get(target.location.path) ?? new Set<number>();
    for (const n of linesToCheck(target)) lines.add(n);
    wanted.set(target.location.path, lines);
  }
  const texts = new Map<string, Map<number, string>>();
  for (const [path, lines] of wanted) {
    if (lines.size > 0) texts.set(path, await read(path, lines));
  }
  return targets.map((t) => suppressionFor(t, (n) => texts.get(t.location.path)?.get(n) ?? null));
}

// DESIGN.md §3.1, §3.2: a secret finding per hit, merged across commits by fingerprint
export async function mapHits(placed: readonly PlacedHit[], ctx: MapContext): Promise<Mapped> {
  const secretHits: SecretHit[] = placed.map(({ hit, path, source }) => ({
    path,
    ruleId: hit.ruleId,
    redactedMatch: redactedMatchOf(hit.match),
    line: hit.startLine,
    column: hit.startColumn,
    source,
  }));
  const occurrences = secretOccurrences(secretHits);
  const suppressed = await suppressions(placed, ctx);
  const commitDates: Record<string, string> = {};
  const findings: ReportedFinding[] = [];
  let dropped = 0;

  placed.forEach(({ hit, path }, i) => {
    const redactedMatch = secretHits[i]?.redactedMatch ?? REDACTED;
    const occurrence = occurrences[i] ?? 0;
    const fp = fingerprintOf({
      kind: "secret",
      ruleId: hit.ruleId,
      path,
      redactedMatch,
      occurrence,
    });
    const tracked = ctx.tracked(path);
    const { description, title } = describe(hit);
    const line = lineOf(hit.startLine);
    const endLine = line === null ? null : Math.max(line, hit.endLine);
    const commits = ctx.lane === "betterleaks-history" && hit.commit !== null ? [hit.commit] : [];
    const candidate = reportedFinding.safeParse({
      fingerprint: fp.ok ? fp.value : "",
      kind: "secret",
      lanes: [ctx.lane],
      scanner: { name: "betterleaks", version: ctx.version },
      primaryId: hit.ruleId,
      ids: [hit.ruleId],
      title,
      location: { path, line, endLine },
      package: null,
      secret: { ruleId: hit.ruleId, description, redactedMatch, tracked, commits },
      workflow: null,
      severity: secretSeverity(tracked),
      threatAtScan: { kev: null, epss: null },
      suppressedInCode: suppressed[i] ?? null,
    });
    if (!fp.ok || !candidate.success) {
      dropped++;
      return;
    }
    findings.push(candidate.data);
    if (hit.commit !== null && hit.date !== null) commitDates[hit.commit] = hit.date;
  });

  const dates = new Map(Object.entries(commitDates));
  return { findings: mergeReported(findings, dates), commitDates, dropped };
}
