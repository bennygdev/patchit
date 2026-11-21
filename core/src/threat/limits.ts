// DESIGN.md §7.1 and §7.2: sources and caps; §7.3: freshness
export const KEV_URL =
  "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json";
export const EPSS_URL = "https://epss.empiricalsecurity.com/epss_scores-current.csv.gz";

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
export const SCAN_WAIT_MS = 30_000;

const MIB = 1024 * 1024;

export type ThreatLimits = {
  kevMaxBytes: number;
  kevMaxEntries: number;
  epssMaxGzipBytes: number;
  epssMaxUnpackedBytes: number;
  epssMaxRows: number;
  epssMaxLineChars: number;
};

export const DEFAULT_LIMITS: ThreatLimits = {
  kevMaxBytes: 32 * MIB,
  kevMaxEntries: 100_000,
  epssMaxGzipBytes: 64 * MIB,
  epssMaxUnpackedBytes: 256 * MIB,
  epssMaxRows: 2_000_000,
  epssMaxLineChars: 1024,
};
