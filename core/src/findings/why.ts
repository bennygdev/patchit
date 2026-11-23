import type { RankReason } from "../api/findings.ts";
import { capitalise, clip, percent, percentile, score } from "./format.ts";
import type { Rankable } from "./rank.ts";
import type { Severity, ZizmorSeverity } from "./schema.ts";
import { LIKELY_EXPLOITED_EPSS, maliciousId, type Threat } from "./tier.ts";

const REASON_MAX = 300;
const VERSIONS_SHOWN = 3;

export type WhyInput = Rankable & {
  severity: Severity;
  workflow: { severity: ZizmorSeverity } | null;
};

const SECRET_WORDS = {
  tracked: "tracked secrets",
  history: "secrets in git history",
  untracked: "untracked secrets",
  unknown: "secrets whose tracking is unknown",
} as const;

// An untracked file's secret that history found in commits reads as one in history (§3.4)
function secretState(f: WhyInput): keyof typeof SECRET_WORDS | null {
  if (f.secret === null) return null;
  const { tracked, commits } = f.secret;
  return tracked === "untracked" && commits.length > 0 ? "history" : tracked;
}

function tierText(f: WhyInput): string | null {
  switch (f.tier) {
    case "malicious": {
      const id = maliciousId(f);
      return id === null ? "Malicious package" : `Malicious package: OSV record ${id}`;
    }
    case "kev": {
      const kev = f.threat.kev;
      if (kev === null) return "Known exploited: in CISA KEV";
      const ransom = kev.ransomware ? ", used in ransomware campaigns" : "";
      return `Known exploited: in CISA KEV since ${kev.dateAdded}${ransom}`;
    }
    case "leaked_secret":
      if (secretState(f) === "history") return "Leaked secret in git history";
      if (secretState(f) === "unknown") {
        return "Leaked secret; patchit couldn't tell whether the file is tracked";
      }
      return "Leaked secret in a tracked file";
    case "likely_exploited": {
      const p = f.threat.epss?.probability ?? 0;
      return `Likely exploited: EPSS ${percent(p)}, above the ${percent(LIKELY_EXPLOITED_EPSS)} line`;
    }
    case "other":
      return null;
  }
}

export function epssText(threat: Threat): string | null {
  const e = threat.epss;
  if (e === null) return null;
  return `EPSS ${percent(e.probability)} (${percentile(e.percentile)}), scores of ${e.scoreDate}`;
}

function severityReason(f: WhyInput): string {
  const s = f.severity;
  if (s.score === null) {
    return f.kind === "workflow" ? "zizmor severity Unknown" : "Severity unknown";
  }
  const label = capitalise(s.label);
  switch (s.source) {
    case "cvss":
      return `CVSS ${score(s.score)} (${label})`;
    case "advisory":
      return `Advisory severity ${label} (${score(s.score)})`;
    case "scanner":
      return `zizmor severity ${capitalise(f.workflow?.severity ?? s.label)} (${score(s.score)})`;
    case "patchit": {
      const state = secretState(f);
      const what = state === null ? "malicious packages" : SECRET_WORDS[state];
      return `Severity ${score(s.score)} (${label}), set by patchit for ${what}`;
    }
  }
}

function fixText(f: WhyInput): string {
  if (f.kind === "secret") return "Fix: rotate, then remove";
  if (f.kind === "workflow") return "Fix: change the workflow";
  const fixed = f.package?.fixedVersions ?? [];
  if (fixed.length === 0) {
    return f.tier === "malicious" ? "Fix: remove the package" : "No fixed version yet";
  }
  const shown = fixed.slice(0, VERSIONS_SHOWN).join(", ");
  const more = fixed.length > VERSIONS_SHOWN ? ` and ${fixed.length - VERSIONS_SHOWN} more` : "";
  return `Fixed in ${shown}${more}`;
}

// DESIGN.md §3.5: one reason per signal, in the order the keys are compared
export function whyThisRank(f: WhyInput): RankReason[] {
  const reasons: RankReason[] = [];
  const add = (signal: RankReason["signal"], text: string | null): void => {
    if (text !== null) reasons.push({ signal, text: clip(text, REASON_MAX) });
  };
  add("tier", tierText(f));
  if (f.tier === "other") {
    add("severity", severityReason(f));
    add("epss", epssText(f.threat));
  } else {
    add("epss", epssText(f.threat));
    add("severity", severityReason(f));
  }
  add("fix", fixText(f));
  return reasons;
}
