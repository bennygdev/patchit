import type { Tier } from "@patchit/core/api/common";

// A shape per tier, so the rank reads without colour; the tier word carries it for screen readers
export function TierGlyph({ tier, className }: { tier: Tier; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden focusable="false">
      {tier === "malicious" && <path d="M5 1h6l4 4v6l-4 4H5l-4-4V5z" fill="currentColor" />}
      {tier === "kev" && <path d="M8 1.5 15 14H1z" fill="currentColor" />}
      {tier === "leaked_secret" && (
        <g fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="5" cy="8" r="3.4" />
          <path d="M8 8h7M12.5 8v3M14.5 8v2" />
        </g>
      )}
      {tier === "likely_exploited" && (
        <>
          <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="8" cy="8" r="2.4" fill="currentColor" />
        </>
      )}
      {/* A dash, not a ring, so it can't pass for the "Mark done" circle beside it */}
      {tier === "other" && <rect x="2" y="6.5" width="12" height="3" rx="1" fill="currentColor" />}
    </svg>
  );
}
