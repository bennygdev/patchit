import type { FindingView, UnitView } from "@patchit/core/api/findings";
import { findingExtras } from "./details.ts";

const label = (f: FindingView) => {
  const name = f.severity.label[0]?.toUpperCase() + f.severity.label.slice(1);
  return f.severity.score === null ? name : `${name} (${f.severity.score.toFixed(1)})`;
};

const epss = (f: FindingView) =>
  f.epss
    ? `${Math.round(f.epss.probability * 100)}% (${Math.round(f.epss.percentile * 100)}th percentile)`
    : "not available";

const TRAINING_NOTE =
  "Only package and advisory data was sent, because this provider may train on it. A paid key or a local model gives a fuller explanation.";

// A fake of the payload in DESIGN.md §10.3, cut down as §10.5 says for training tiers
export function buildPayload(unit: UnitView, findings: FindingView[], trains: boolean): string {
  const inUnit = findings.filter((f) => unit.fingerprints.includes(f.fingerprint));
  const advisories = inUnit.flatMap((f) =>
    (findingExtras[f.fingerprint]?.advisories ?? []).map((a) => ({
      id: a.id,
      summary: a.summary,
      details: a.details,
    })),
  );
  const excerpts = trains
    ? []
    : inUnit.flatMap((f) => {
        const excerpt = findingExtras[f.fingerprint]?.excerpt;
        return excerpt ? [excerpt] : [];
      });
  const payload = {
    // A file unit's title names its path, which a training tier never gets (DESIGN.md §10.5)
    unit: { kind: unit.kind, title: trains && unit.kind === "file" ? "Fix a file" : unit.title },
    findings: inUnit.map((f, i) => ({
      ref: `f${i + 1}`,
      kind: f.kind,
      ids: f.ids,
      severity: label(f),
      kev: f.kev !== null,
      epss: epss(f),
      ...(f.package
        ? {
            package: {
              ecosystem: f.package.ecosystem,
              name: f.package.name,
              version: f.package.version,
              fixedVersions: f.package.fixedVersions,
            },
          }
        : {}),
      ...(f.secret ? { rule: { id: f.secret.ruleId, description: f.secret.description } } : {}),
      ...(f.workflow ? { rule: { id: f.workflow.ruleId, description: f.title } } : {}),
      ...(trains ? {} : { path: f.location.path, line: f.location.line }),
    })),
    advisories,
    excerpts,
    notes: trains ? [TRAINING_NOTE] : [],
  };
  return JSON.stringify(payload, null, 2);
}
