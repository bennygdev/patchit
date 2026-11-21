import type { IgnoreReason } from "../api/findings.ts";
import type { EvaluatedFinding } from "../findings/evaluate.ts";
import type { StoredFinding } from "../findings/schema.ts";
import { keptOutOfGit } from "../prompts/steps/secret.ts";
import { levelOf, ruleIdOf } from "./sarif-rules.ts";
import type { SarifLocation, SarifResult, SarifSuppression } from "./sarif-types.ts";

export const SRCROOT = "%SRCROOT%";
const VERSIONS_SHOWN = 3;

const REASON_WORDS: Record<IgnoreReason, string> = {
  not_affected: "Not affected",
  false_positive: "False positive",
  tolerable_risk: "Tolerable risk",
  fix_started: "Fix started",
  no_time: "No time",
};

const TRACKED_WORDS = {
  tracked: "in a tracked file",
  history: "only in git history",
  untracked: "in an untracked file",
  unknown: "and patchit couldn't tell whether the file is tracked",
} as const;

// Each segment percent-encoded, so spaces, # and : stay inside a relative URI reference
export function uriOf(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

// DESIGN.md §15.2: package findings point at line 1 of their lockfile
export function locationOf(path: string, line: number | null, endLine: number | null) {
  const startLine = line ?? 1;
  const region =
    endLine !== null && line !== null && endLine > startLine
      ? { startLine, endLine }
      : { startLine };
  const location: SarifLocation = {
    physicalLocation: { artifactLocation: { uri: uriOf(path), uriBaseId: SRCROOT }, region },
  };
  return location;
}

// Our own words; never the match, the line's text or any excerpt (DESIGN.md §9.8, §15.2)
export function messageOf(f: StoredFinding): string {
  switch (f.kind) {
    case "package": {
      const p = f.package;
      const what = `${p.name} ${p.version} (${p.ecosystem})`;
      if (p.malicious) return `${what} is a malicious package: ${f.primaryId}. Remove it.`;
      const fixed = p.fixedVersions.slice(0, VERSIONS_SHOWN).join(", ");
      const fix = fixed === "" ? "No fixed version yet." : `Fixed in ${fixed}.`;
      return `${what} is affected by ${f.primaryId}: ${f.title}. ${fix}`;
    }
    case "secret": {
      const s = f.secret;
      const states = [{ tracked: s.tracked, commits: s.commits.length }];
      const fix = keptOutOfGit(f.location.path, states)
        ? "Keep the file out of git; rotate it only if it was ever committed or shared."
        : "Rotate it, then remove it.";
      return `${s.description} found ${TRACKED_WORDS[s.tracked]} (Betterleaks rule ${s.ruleId}). ${fix}`;
    }
    case "workflow":
      return `${f.title} (zizmor rule ${f.workflow.ruleId}).`;
  }
}

function words(id: string): string {
  return id.replaceAll("_", " ");
}

// DESIGN.md §15.2: inSource for markers in the code, external for the user's own ignores
export function suppressionsOf(e: EvaluatedFinding): SarifSuppression[] {
  const out: SarifSuppression[] = [];
  const marked = e.finding.suppressedInCode;
  if (marked !== null) {
    out.push({
      kind: "inSource",
      status: "accepted",
      justification: `Suppressed in code: "${marked.marker}" on line ${marked.line}.`,
      location: locationOf(marked.path, marked.line, null),
    });
  }
  const ignore = e.ignore;
  if (ignore?.active === true) {
    const vex = ignore.justification === null ? "" : ` (${words(ignore.justification)})`;
    const comment = ignore.comment === null ? "" : `: ${ignore.comment}`;
    out.push({
      kind: "external",
      status: "accepted",
      guid: ignore.id,
      justification: `${REASON_WORDS[ignore.reason]}${vex}${comment}`,
      properties: {
        patchit: {
          reason: ignore.reason,
          justification: ignore.justification,
          expiry: ignore.expiry,
          createdAt: ignore.createdAt,
          fromAiSuggestion: ignore.fromAiSuggestion,
        },
      },
    });
  }
  return out;
}

// DESIGN.md §15.2: our fingerprint, so GitHub keeps one alert however the lines move
export function resultOf(e: EvaluatedFinding, ruleIndex: number): SarifResult {
  const f = e.finding;
  return {
    ruleId: ruleIdOf(f),
    ruleIndex,
    kind: "fail",
    level: levelOf(f.severity.score),
    message: { text: messageOf(f) },
    locations: [locationOf(f.location.path, f.location.line, f.location.endLine)],
    partialFingerprints: {
      primaryLocationLineHash: `${f.fingerprint}:1`,
      "patchit/v1": f.fingerprint,
    },
    suppressions: suppressionsOf(e),
    properties: {
      patchit: {
        rank: e.rank,
        tier: e.tier,
        lifecycle: e.lifecycle,
        triage: e.triage,
        unitId: e.unitId,
        ids: [...f.ids],
        why: e.why.map((w) => w.text),
      },
    },
  };
}
