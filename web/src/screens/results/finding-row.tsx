import type { FindingView } from "@patchit/core/api/findings";
import { FileCode2, KeyRound, Package, Workflow } from "lucide-react";
import { Epss, KevBadge, NewChip, Severity, tierText } from "@/components/signals";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate } from "@/lib/format";
import { href } from "@/lib/nav";
import { reasonText } from "@/screens/results/ignore-form";

const kindIcon = { package: Package, secret: KeyRound, workflow: Workflow } as const;
const kindText = { package: "Package", secret: "Secret", workflow: "Workflow" } as const;
const reopenText = {
  seen_again: "Reopened: seen again",
  ignore_expired: "Reopened: ignore expired",
  fix_available: "Reopened: a fix is out",
  tier_rose: "Reopened: risk rose",
} as const;

function where(f: FindingView): string {
  if (f.package) return `${f.package.name} ${f.package.version} · ${f.location.path}`;
  return f.location.line ? `${f.location.path}:${f.location.line}` : f.location.path;
}

// The "why this rank" tooltip: one line per ranking signal (DESIGN.md §3.5)
function RankBadge({ f }: { f: FindingView }) {
  return (
    <Tooltip>
      <TooltipTrigger
        className="w-9 shrink-0 rounded-md py-0.5 text-center font-mono text-sm font-medium tabular-nums hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Rank ${f.rank}: why`}
      >
        #{f.rank}
      </TooltipTrigger>
      <TooltipContent side="right" className="max-w-xs">
        <div>
          <p className="font-medium">Why rank {f.rank}</p>
          <ul className="mt-1 list-disc pl-4">
            {f.why.map((reason) => (
              <li key={reason.signal}>{reason.text}</li>
            ))}
          </ul>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

export function FindingRow({
  f,
  repoId,
  selected,
  onSelect,
  sinceLabel,
}: {
  f: FindingView;
  repoId: string;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  sinceLabel: string;
}) {
  const Icon = kindIcon[f.kind];
  return (
    <li className="flex items-start gap-3 px-3 py-3 hover:bg-muted/40 md:px-4">
      <div className="-m-2 flex p-2">
        <Checkbox
          checked={selected}
          onCheckedChange={(checked) => onSelect(checked === true)}
          aria-label={`Select ${f.title}`}
        />
      </div>
      {f.rank !== null ? <RankBadge f={f} /> : <span className="w-9 shrink-0" />}
      <a
        href={href({ name: "findings", repoId, fingerprint: f.fingerprint })}
        className="min-w-0 flex-1"
      >
        <p className="flex items-start gap-2">
          <Icon
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-label={kindText[f.kind]}
          />
          <span className="font-medium break-words">{f.title}</span>
        </p>
        <p className="mt-0.5 truncate pl-6 font-mono text-xs text-muted-foreground">
          {f.ids[0]} · {where(f)}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6">
          {f.tier === "malicious" && <Badge variant="destructive">Malicious</Badge>}
          {f.kev && <KevBadge kev={f.kev} />}
          {f.tier === "leaked_secret" && (
            <Badge variant="secondary">{tierText.leaked_secret}</Badge>
          )}
          <Severity severity={f.severity} />
          {f.epss && <Epss epss={f.epss} />}
          {f.newSinceLast && <NewChip>New since last scan</NewChip>}
          {f.lifecycle === "reopened" && f.reopenReason && (
            <Badge variant="outline">{reopenText[f.reopenReason]}</Badge>
          )}
          {!f.newSinceLast && f.newSinceBaseline && f.rank !== null && (
            <Badge variant="outline">{`New ${sinceLabel}`}</Badge>
          )}
          {f.aiSuggestion && <Badge variant="outline">Provisionally ignored</Badge>}
          {f.notCheckedInLatest && <Badge variant="outline">Not checked in the latest scan</Badge>}
          {f.ignore && (
            <Badge variant="secondary">
              Ignored: {reasonText[f.ignore.reason]}
              {f.ignore.expiry.kind === "date" && ` until ${formatDate(f.ignore.expiry.date)}`}
              {f.ignore.expiry.kind === "fix_available" && " until a fix is available"}
            </Badge>
          )}
          {f.suppressedInCode && (
            <Badge variant="secondary" className="font-mono">
              <FileCode2 />
              {f.suppressedInCode.marker}
            </Badge>
          )}
          {f.lifecycle === "resolved" && <Badge variant="secondary">Marked resolved</Badge>}
          {f.lifecycle === "not_observed" && (
            <Badge variant="secondary">Not seen in the latest scan</Badge>
          )}
        </div>
        {f.rankChange && <p className="mt-1 pl-6 text-xs text-primary">{f.rankChange.text}</p>}
      </a>
    </li>
  );
}
