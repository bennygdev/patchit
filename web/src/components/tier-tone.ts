import type { Tier } from "@patchit/core/api/common";

// Literal class names, so Tailwind finds each one; secrets take dark text on their gold
export const stubTone: Record<Tier, string> = {
  malicious: "bg-tier-malicious text-tier-on",
  kev: "bg-tier-kev text-tier-on",
  leaked_secret: "bg-tier-secret text-tier-secret-on",
  likely_exploited: "bg-tier-epss text-tier-on",
  other: "bg-tier-other text-tier-on",
};

export const barTone: Record<Tier, string> = {
  malicious: "bg-tier-malicious",
  kev: "bg-tier-kev",
  leaked_secret: "bg-tier-secret",
  likely_exploited: "bg-tier-epss",
  other: "bg-tier-other",
};

export const textTone: Record<Tier, string> = {
  malicious: "text-tier-malicious",
  kev: "text-tier-kev",
  leaked_secret: "text-tier-secret-ink",
  likely_exploited: "text-tier-epss",
  other: "text-tier-other",
};

// flex-grow 1 to 24 for the triage line's segments (GROW_STEPS in lib/triage.ts)
export const growClass: readonly string[] = [
  "grow-0",
  "grow",
  "grow-2",
  "grow-3",
  "grow-4",
  "grow-5",
  "grow-6",
  "grow-7",
  "grow-8",
  "grow-9",
  "grow-10",
  "grow-11",
  "grow-12",
  "grow-13",
  "grow-14",
  "grow-15",
  "grow-16",
  "grow-17",
  "grow-18",
  "grow-19",
  "grow-20",
  "grow-21",
  "grow-22",
  "grow-23",
  "grow-24",
];
