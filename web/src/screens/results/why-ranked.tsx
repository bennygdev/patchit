import type { FindingDetail } from "@patchit/core/api/findings";
import type { ReactNode } from "react";
import { CvssLadder } from "@/components/cvss-ladder";
import { EpssGauge } from "@/components/epss-gauge";
import { MovedNote } from "@/components/moved-note";
import { formatDate, formatDateTime } from "@/lib/format";
import { SheetSection } from "@/screens/results/sheet-section";

const trackedText = {
  tracked: "In a file git tracks: anyone with a copy of the repository has it.",
  history: "Only in past commits: still in every clone.",
  untracked: "In a file git doesn't track.",
  unknown: "patchit couldn't tell whether git tracks this file, so it ranks it as tracked.",
} as const;

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

// The ranking signals of DESIGN.md §3.5, one per row, with the gauge and the ladder
export function WhyRanked({ f, sinceLabel }: { f: FindingDetail; sinceLabel: string }) {
  const tierReason = f.why.find((r) => r.signal === "tier")?.text;
  return (
    <SheetSection title="Why it's ranked here">
      <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-3 md:grid-cols-[7.5rem_minmax(0,1fr)]">
        {f.tier === "malicious" && tierReason && <Fact term="Malicious">{tierReason}</Fact>}
        {f.secret && <Fact term="Leaked secret">{trackedText[f.secret.tracked]}</Fact>}
        {f.kind === "package" && (
          <Fact term="Known exploited">
            {f.kev
              ? `In CISA's list since ${formatDate(f.kev.dateAdded)}${f.kev.ransomware ? ", used in ransomware" : ""}`
              : "Not in CISA's list"}
          </Fact>
        )}
        {f.kind === "package" && (
          <Fact term="EPSS">{f.epss ? <EpssGauge epss={f.epss} /> : "Not available"}</Fact>
        )}
        <Fact term="Severity">
          <CvssLadder severity={f.severity} />
        </Fact>
        <Fact term="Seen">
          First {formatDate(f.firstSeenAt)}, last {formatDateTime(f.lastSeenAt)}
        </Fact>
      </dl>
      {f.rankChange && <MovedNote change={f.rankChange} tier={f.tier} />}
      {f.rank !== null && f.newSinceBaseline && (
        <p className="text-[12.5px] text-foreground/75">New {sinceLabel}.</p>
      )}
    </SheetSection>
  );
}
