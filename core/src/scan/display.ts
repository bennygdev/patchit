import type { AdvisoryRecord } from "../api/finding-detail.ts";
import { TITLE_MAX } from "../api/findings.ts";
import { clip } from "../findings/format.ts";
import type { ReportedFinding } from "../findings/schema.ts";
import { readThreat } from "../findings/tier.ts";
import { cleanLine, cleanText } from "../prompts/clean.ts";
import { ADVISORY_CAPS, clipText } from "../scanners/osv/advisories.ts";
import type { ThreatLookup } from "../threat/lookup.ts";

const DESCRIPTION_MAX = 300;
const ANNOTATION_MAX = 500;
const ROUTE_MAX = 1000;

const shown = (text: string, max: number) => clip(cleanLine(text).replace(/\s+/g, " ").trim(), max);

// DESIGN.md §9.4: titles and display strings cleaned once, at scan time; an empty one falls back
export function cleanFinding(f: ReportedFinding): ReportedFinding {
  const title = shown(f.title, TITLE_MAX) || f.primaryId;
  if (f.kind === "secret") {
    const description = shown(f.secret.description, DESCRIPTION_MAX) || f.secret.ruleId;
    return { ...f, title, secret: { ...f.secret, description } };
  }
  if (f.kind === "workflow") {
    const route = f.workflow.route === null ? "" : shown(f.workflow.route, ROUTE_MAX);
    const annotation = shown(f.workflow.annotation, ANNOTATION_MAX);
    return { ...f, title, workflow: { ...f.workflow, route: route || null, annotation } };
  }
  return { ...f, title };
}

export function withThreat(f: ReportedFinding, lookup: ThreatLookup | null): ReportedFinding {
  const { kev, epss } = readThreat(f.ids, lookup);
  return {
    ...f,
    threatAtScan: {
      kev: kev === null ? null : { dateAdded: kev.dateAdded, ransomware: kev.ransomware },
      epss:
        epss === null
          ? null
          : {
              probability: epss.probability,
              percentile: epss.percentile,
              scoreDate: epss.scoreDate,
            },
    },
  };
}

// Advisory text is shown in the detail view, so it's cleaned too; the prompts clean it again
export function cleanAdvisory(record: AdvisoryRecord): AdvisoryRecord {
  return {
    ...record,
    summary: clipText(cleanText(record.summary), ADVISORY_CAPS.summary),
    details: clipText(cleanText(record.details), ADVISORY_CAPS.details),
  };
}
