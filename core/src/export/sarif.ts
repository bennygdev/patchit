import { gzipSync } from "node:zlib";
import type { EvaluatedFinding } from "../findings/evaluate.ts";
import type { Result } from "../findings/result.ts";
import type { ExportInput } from "./input.ts";
import { buildRun, groupRuns, type RunExtras, type RunGroup } from "./sarif-runs.ts";
import type { SarifLog, SarifNotification, SarifTrimmed } from "./sarif-types.ts";

export const SARIF_SCHEMA_URI =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";

export type SarifLimits = {
  runsPerFile: number;
  resultsPerRun: number;
  gzipBytes: number;
  // GitHub accepts more than this per run but shows only this many, by severity
  shownPerRun: number;
};

// DESIGN.md §15.2: GitHub's code scanning limits; 10 MB read as decimal megabytes, to be safe
export const GITHUB_LIMITS: SarifLimits = {
  runsPerFile: 20,
  resultsPerRun: 25_000,
  gzipBytes: 10_000_000,
  shownPerRun: 5_000,
};

export type SarifExport = { log: SarifLog; body: string; gzipBytes: number; notes: string[] };

const count = (n: number): string => n.toLocaleString("en-GB");

type Rendered = SarifExport;

function extrasOf(
  group: RunGroup,
  kept: number,
  capped: boolean,
  sized: boolean,
  limits: SarifLimits,
): RunExtras {
  const notes: SarifNotification[] = [];
  const because: string[] = [];
  if (capped) because.push(`GitHub accepts at most ${count(limits.resultsPerRun)} per run`);
  if (sized) because.push(`the file must stay under ${count(limits.gzipBytes)} bytes gzipped`);
  const total = group.members.length;
  let trimmed: SarifTrimmed | null = null;
  if (because.length > 0) {
    const message = `patchit kept the ${count(kept)} best-ranked of ${count(total)} ${group.scanner} results: ${because.join(", and ")}.`;
    notes.push({ level: "warning", message: { text: message } });
    trimmed = { total, kept, resultsPerRun: capped, fileSize: sized, message };
  }
  if (kept > limits.shownPerRun) {
    const text = `GitHub shows only the top ${count(limits.shownPerRun)} results of a run, by severity.`;
    notes.push({ level: "note", message: { text } });
  }
  return { notes, trimmed };
}

function render(
  input: ExportInput,
  groups: readonly RunGroup[],
  dropped: readonly string[],
  limits: SarifLimits,
  threshold: number,
): Rendered {
  const order = new Map<EvaluatedFinding, number>(input.read.findings.map((e, i) => [e, i]));
  const notes: string[] = [];
  const runs = groups.map((group) => {
    const capped = group.members.slice(0, limits.resultsPerRun);
    const kept = capped.filter((e) => (order.get(e) ?? Infinity) < threshold);
    const extras = extrasOf(
      group,
      kept.length,
      capped.length < group.members.length,
      kept.length < capped.length,
      limits,
    );
    for (const n of extras.notes) if (n.level === "warning") notes.push(n.message.text);
    return buildRun(group, kept, input, extras);
  });
  const log: SarifLog = { $schema: SARIF_SCHEMA_URI, version: "2.1.0", runs };
  if (dropped.length > 0) {
    const text = `patchit left out the results of ${dropped.join(", ")}: GitHub accepts at most ${limits.runsPerFile} runs per file.`;
    log.properties = { patchit: { droppedRuns: [...dropped], message: text } };
    notes.push(text);
  }
  const body = `${JSON.stringify(log, null, 2)}\n`;
  return { log, body, gzipBytes: gzipSync(body).length, notes };
}

// DESIGN.md §15.2: one run per scanner; past GitHub's limits the best-ranked results are kept
export function buildSarifExport(
  input: ExportInput,
  limits: SarifLimits = GITHUB_LIMITS,
): Result<SarifExport> {
  const all = groupRuns(input);
  const groups = all.slice(0, limits.runsPerFile);
  const dropped = all.slice(limits.runsPerFile).map((g) => g.scanner);
  const fits = (r: Rendered): boolean => r.gzipBytes <= limits.gzipBytes;
  const total = input.read.findings.length;
  const full = render(input, groups, dropped, limits, total);
  if (fits(full)) return { ok: true, value: full };
  let best = render(input, groups, dropped, limits, 0);
  if (!fits(best)) {
    return { ok: false, error: "The SARIF file is over GitHub's size limit even with no results." };
  }
  // The largest prefix of the ranked findings that still fits
  let lo = 1;
  let hi = total - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const r = render(input, groups, dropped, limits, mid);
    if (fits(r)) {
      best = r;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { ok: true, value: best };
}
