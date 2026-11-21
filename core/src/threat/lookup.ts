import { normaliseCve } from "./cve.ts";
import type { EpssData, EpssEntry } from "./epss.ts";
import type { KevData, KevEntry } from "./kev.ts";

export type ThreatJoin = { kev: KevEntry | null; epss: EpssEntry | null };

export type ThreatLookup = {
  available: { kev: boolean; epss: boolean };
  kev(cve: string): KevEntry | null;
  epss(cve: string): EpssEntry | null;
  forIds(ids: readonly string[]): ThreatJoin;
};

// DESIGN.md §7.1 and §3.5: a finding is KEV when any CVE in its IDs is listed
export function createLookup(kevData: KevData | null, epssData: EpssData | null): ThreatLookup {
  const kev = (cve: string): KevEntry | null => {
    const id = normaliseCve(cve);
    return id === null || kevData === null ? null : (kevData.entries.get(id) ?? null);
  };
  const epss = (cve: string): EpssEntry | null => {
    const id = normaliseCve(cve);
    return id === null || epssData === null ? null : epssData.get(id);
  };
  return {
    available: { kev: kevData !== null, epss: epssData !== null },
    kev,
    epss,
    // With several CVE aliases: the earliest KEV listing and the highest EPSS probability
    forIds(ids) {
      let dateAdded: string | null = null;
      let ransomware = false;
      let bestEpss: EpssEntry | null = null;
      for (const id of ids) {
        const k = kev(id);
        if (k !== null) {
          if (dateAdded === null || k.dateAdded < dateAdded) dateAdded = k.dateAdded;
          ransomware ||= k.ransomware;
        }
        const e = epss(id);
        if (e !== null && (bestEpss === null || e.probability > bestEpss.probability)) bestEpss = e;
      }
      return { kev: dateAdded === null ? null : { dateAdded, ransomware }, epss: bestEpss };
    },
  };
}
