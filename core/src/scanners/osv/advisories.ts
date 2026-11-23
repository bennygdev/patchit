import { isoTime } from "../../api/common.ts";
import { type AdvisoryRecord, advisoryRecord } from "../../api/finding-detail.ts";
import { ADVISORY_ID_MAX } from "../../findings/schema.ts";
import type { OsvVulnerability } from "./report-schema.ts";

// DESIGN.md §12.3 (defaults): what one advisory record may keep
export const ADVISORY_CAPS = {
  summary: 1000,
  details: 20_000,
  aliases: 50,
  references: 50,
  severity: 10,
  referenceType: 50,
  url: 2048,
  severityType: 50,
  score: 200,
} as const;

// Clips to zod's measure (UTF-16 units) without splitting a surrogate pair
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

// IDs become keys of the scan's advisories map, where "__proto__" would replace its prototype
export function isAdvisoryId(id: string): boolean {
  return id.length > 0 && id.length <= ADVISORY_ID_MAX && id !== "__proto__";
}

const timeOrNull = (value: string | undefined): string | null =>
  value !== undefined && isoTime.safeParse(value).success ? value : null;

const fits = (value: string, max: number) => value.length > 0 && value.length <= max;

// Advisory text is untrusted: kept as data for display and the fences in DESIGN.md §9.4
export function advisoryRecordOf(vuln: OsvVulnerability): AdvisoryRecord | null {
  if (!isAdvisoryId(vuln.id)) return null;
  const record: AdvisoryRecord = {
    id: vuln.id,
    aliases: [...new Set(vuln.aliases ?? [])]
      .filter((alias) => isAdvisoryId(alias) && alias !== vuln.id)
      .slice(0, ADVISORY_CAPS.aliases),
    summary: clipText(vuln.summary ?? "", ADVISORY_CAPS.summary),
    details: clipText(vuln.details ?? "", ADVISORY_CAPS.details),
    published: timeOrNull(vuln.published),
    modified: timeOrNull(vuln.modified),
    references: (vuln.references ?? [])
      .filter(
        (ref) => fits(ref.type, ADVISORY_CAPS.referenceType) && fits(ref.url, ADVISORY_CAPS.url),
      )
      .slice(0, ADVISORY_CAPS.references),
    severity: (vuln.severity ?? [])
      .filter(
        (entry) =>
          fits(entry.type, ADVISORY_CAPS.severityType) && fits(entry.score, ADVISORY_CAPS.score),
      )
      .slice(0, ADVISORY_CAPS.severity),
  };
  return advisoryRecord.safeParse(record).success ? record : null;
}
