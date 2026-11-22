import type { FindingView } from "../api/findings.ts";
import type { EvaluatedFinding } from "./evaluate.ts";
import { fixAvailable } from "./tier.ts";

// DESIGN.md §16.4: the API's view adds the derived fields and leaves out the redacted match
export function toFindingView(e: EvaluatedFinding): FindingView {
  const f = e.finding;
  return {
    fingerprint: f.fingerprint,
    unitId: e.unitId,
    kind: f.kind,
    lanes: [...f.lanes],
    title: f.title,
    ids: [...f.ids],
    rank: e.rank,
    tier: e.tier,
    why: e.why,
    rankChange: e.rankChange,
    severity: f.severity,
    epss: e.threat.epss,
    kev: e.threat.kev,
    location: f.location,
    package:
      f.package === null
        ? null
        : {
            ecosystem: f.package.ecosystem,
            name: f.package.name,
            version: f.package.version,
            fixedVersions: [...f.package.fixedVersions],
            fixAvailable: fixAvailable(f),
            malicious: f.package.malicious,
          },
    secret:
      f.secret === null
        ? null
        : {
            ruleId: f.secret.ruleId,
            description: f.secret.description,
            tracked: f.secret.tracked,
            commits: [...f.secret.commits],
          },
    workflow:
      f.workflow === null ? null : { ruleId: f.workflow.ruleId, confidence: f.workflow.confidence },
    lifecycle: e.lifecycle,
    reopenReason: e.reopenReason,
    triage: e.triage,
    ignore: e.ignore,
    done: e.done,
    suppressedInCode: f.suppressedInCode,
    aiSuggestion: e.aiSuggestion,
    newSinceLast: e.newSinceLast,
    newSinceBaseline: e.newSinceBaseline,
    notCheckedInLatest: f.notChecked,
    firstSeenAt: f.firstSeenAt,
    lastSeenAt: f.lastSeenAt,
    scanner: f.scanner,
  };
}
