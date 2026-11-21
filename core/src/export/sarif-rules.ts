import type { StoredFinding } from "../findings/schema.ts";
import type { SarifLevel, SarifRule } from "./sarif-types.ts";

const OSV_RECORD = "https://osv.dev/vulnerability/";
const ZIZMOR_AUDITS = "https://docs.zizmor.sh/audits/#";

export const SCANNER_URIS: Readonly<Record<string, string>> = {
  "osv-scanner": "https://github.com/google/osv-scanner",
  betterleaks: "https://github.com/betterleaks/betterleaks",
  zizmor: "https://docs.zizmor.sh/",
};
export const PATCHIT_URI = "https://github.com/bennygdev/patchit";

// DESIGN.md §15.2: one stable rule per advisory, Betterleaks rule or zizmor rule
export function ruleIdOf(f: StoredFinding): string {
  switch (f.kind) {
    case "package":
      return `package/${f.primaryId}`;
    case "secret":
      return `secret/${f.secret.ruleId}`;
    case "workflow":
      return `workflow/${f.workflow.ruleId}`;
  }
}

// DESIGN.md §15.2: error from 7.0, warning from 4.0, note below that or when unknown
export function levelOf(score: number | null): SarifLevel {
  if (score !== null && score >= 7) return "error";
  if (score !== null && score >= 4) return "warning";
  return "note";
}

const LEVEL_ORDER: readonly SarifLevel[] = ["note", "warning", "error"];

function helpOf(f: StoredFinding): { uri: string; text: string; full: string } {
  switch (f.kind) {
    case "package": {
      const others = f.ids.filter((id) => id !== f.primaryId);
      const aka = others.length === 0 ? "" : ` (also ${others.join(", ")})`;
      const text = f.package.malicious
        ? "This package is malicious. Remove it, then rotate any secret the install could read."
        : "Upgrade the package to a fixed version, or remove it if nothing needs it.";
      return {
        uri: `${OSV_RECORD}${encodeURIComponent(f.primaryId)}`,
        text,
        full: `${f.primaryId}${aka}`,
      };
    }
    case "secret":
      return {
        uri: SCANNER_URIS.betterleaks ?? PATCHIT_URI,
        text: "Rotate the secret with its issuer first, then remove it from the file and from history.",
        full: `${f.secret.description} (Betterleaks rule ${f.secret.ruleId})`,
      };
    case "workflow": {
      const uri = `${ZIZMOR_AUDITS}${encodeURIComponent(f.workflow.ruleId)}`;
      return {
        uri,
        text: `Fix it as zizmor's documentation for ${f.workflow.ruleId} describes.`,
        full: `${f.title} (zizmor rule ${f.workflow.ruleId})`,
      };
    }
  }
}

// One descriptor per rule, from its best-ranked finding; severity is the highest among them
export function ruleOf(members: readonly StoredFinding[]): SarifRule | null {
  const first = members[0];
  if (first === undefined) return null;
  const scores = members.flatMap((m) => (m.severity.score === null ? [] : [m.severity.score]));
  const top = scores.length === 0 ? null : Math.max(...scores);
  const level = members
    .map((m) => levelOf(m.severity.score))
    .reduce((a, b) => (LEVEL_ORDER.indexOf(b) > LEVEL_ORDER.indexOf(a) ? b : a), "note");
  const help = helpOf(first);
  return {
    id: ruleIdOf(first),
    shortDescription: { text: first.kind === "secret" ? first.secret.description : first.title },
    fullDescription: { text: help.full },
    helpUri: help.uri,
    help: { text: help.text },
    defaultConfiguration: { level },
    properties: {
      tags: ["security", first.kind],
      ...(top === null || top === 0 ? {} : { "security-severity": top.toFixed(1) }),
    },
  };
}
