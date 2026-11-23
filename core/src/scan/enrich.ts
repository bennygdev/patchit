import type { AdvisoryRecord } from "../api/finding-detail.ts";
import type { Target } from "../api/findings.ts";
import { applyLifecycle, type LaneStates } from "../findings/lifecycle.ts";
import { plural } from "../findings/plural.ts";
import type { ReportedFinding, StoredFinding } from "../findings/schema.ts";
import type { RunnerDeps } from "../scanners/run/launch.ts";
import type { ScanRoot } from "../source/scan-root.ts";
import { cleanAdvisory, cleanFinding, withThreat } from "./display.ts";
import { computeExcerpts } from "./excerpts.ts";
import { LANES } from "./lane-status.ts";
import type { LaneResults } from "./lanes.ts";
import type { StoredExcerpt } from "./result.ts";
import { scanTargets, targetAdvisories } from "./targets.ts";
import type { ScanDeps, ScanRequest, ScanScanners } from "./types.ts";

export type EnrichInput = {
  request: ScanRequest;
  deps: ScanDeps;
  scanners: ScanScanners;
  root: ScanRoot;
  lanes: LaneResults;
  states: LaneStates;
  runner: RunnerDeps;
  githubToken: string | null;
  seenAt: string;
};

export type EnrichedBody = {
  notes: string[];
  findings: StoredFinding[];
  advisories: Record<string, AdvisoryRecord>;
  excerpts: Record<string, StoredExcerpt>;
  targets: Record<string, Target[]>;
};

const redactionNote = (files: number) =>
  `No excerpt was stored for ${plural(files, "file")}: the secret check on its lines failed, so nothing unredacted was kept.`;

// DESIGN.md §8 steps 6 to 8: findings, lifecycle, then excerpts and targets while the root exists
export async function enrichScan(
  input: EnrichInput,
): Promise<{ ok: true; body: EnrichedBody } | { ok: false }> {
  const { request, deps, root, lanes } = input;
  const lookup = deps.threat.lookup();
  const reported: ReportedFinding[] = [];
  for (const lane of LANES) {
    const outcome = lanes.outcomes.get(lane);
    // A failed lane may still have kept findings: Betterleaks' partial report (DESIGN.md §5.6)
    if (outcome?.state === "done" || outcome?.state === "failed")
      reported.push(...outcome.findings);
  }
  const findings = applyLifecycle({
    scan: { scanId: request.scanId, seenAt: input.seenAt },
    reported: reported.map((f) => withThreat(cleanFinding(f), lookup)),
    previous: request.previous,
    lanes: input.states,
    commitDates: lanes.commitDates,
  });
  const observed = findings.filter((f) => f.observed);

  const redact = (text: string) =>
    input.scanners.redact(text, {
      pins: deps.pins,
      platform: deps.platform,
      scannersDir: deps.scannersDir,
      signal: deps.signal,
      runner: input.runner,
      hostPlatform: deps.hostPlatform,
    });
  // Every secret's lines are redacted, carried ones too: a failed lane may have missed them
  const secrets = findings.filter((f) => f.kind === "secret");
  const excerpts = await computeExcerpts(observed, secrets, {
    scanRoot: root.path,
    redact,
    signal: deps.signal,
  });
  if (!excerpts.ok) return { ok: false };

  const targets = await scanTargets(observed, targetAdvisories(observed, lanes.ranges), root.path, {
    osvMode: request.osv.mode,
    osvFetch: deps.osvFetch,
    githubFetch: deps.githubFetch,
    githubToken: input.githubToken,
    signal: deps.signal,
  });
  if (!targets.ok) return { ok: false };

  const notes = [...lanes.notes];
  if (excerpts.failedFiles > 0) notes.push(redactionNote(excerpts.failedFiles));
  const advisories = Object.fromEntries(
    Object.entries(lanes.advisories).map(([id, record]) => [id, cleanAdvisory(record)]),
  );
  return {
    ok: true,
    body: { notes, findings, advisories, excerpts: excerpts.excerpts, targets: targets.targets },
  };
}
