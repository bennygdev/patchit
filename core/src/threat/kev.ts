import { z } from "zod";
import { isCveId } from "./cve.ts";
import type { ThreatLimits } from "./limits.ts";
import { errorText, fail, ok, type Result } from "./result.ts";

export type KevEntry = { dateAdded: string; ransomware: boolean };

export type KevData = {
  catalogVersion: string;
  dateReleased: string;
  entries: ReadonlyMap<string, KevEntry>;
};

const kevEntrySchema = z.object({
  cveID: z.string().refine(isCveId, "not a CVE ID"),
  dateAdded: z.iso.date(),
  knownRansomwareCampaignUse: z.string().max(64),
  vulnerabilityName: z.string().max(2000),
  dueDate: z.iso.date(),
});

function kevSchema(maxEntries: number) {
  return z.object({
    catalogVersion: z.string().min(1).max(64),
    dateReleased: z.iso.datetime({ offset: true }),
    count: z.number().int().nonnegative(),
    vulnerabilities: z.array(kevEntrySchema).min(1).max(maxEntries),
  });
}

// DESIGN.md §7.1: the fields patchit reads from CISA's catalogue, checked with zod
export function parseKev(bytes: Uint8Array, limits: ThreatLimits): Result<KevData> {
  if (bytes.byteLength > limits.kevMaxBytes) {
    return fail(`the file is larger than the ${limits.kevMaxBytes}-byte cap`);
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (err) {
    return fail(`not valid JSON (${errorText(err)})`);
  }
  const parsed = kevSchema(limits.kevMaxEntries).safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined ? "" : ` at ${issue.path.map(String).join(".") || "the top"}`;
    return fail(`not in CISA's KEV format${where}`);
  }
  const entries = new Map<string, KevEntry>();
  for (const row of parsed.data.vulnerabilities) {
    const entry = {
      dateAdded: row.dateAdded,
      ransomware: row.knownRansomwareCampaignUse === "Known",
    };
    const earlier = entries.get(row.cveID);
    if (earlier === undefined || entry.dateAdded < earlier.dateAdded) entries.set(row.cveID, entry);
  }
  return ok({
    catalogVersion: parsed.data.catalogVersion,
    dateReleased: parsed.data.dateReleased,
    entries,
  });
}
