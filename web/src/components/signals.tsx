import type { ScanStatus, SeverityLabel, Tier } from "@patchit/core/api/common";
import type { FindingView } from "@patchit/core/api/findings";
import { percent } from "@patchit/core/findings/format";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { percentile, severityText } from "@/lib/format";

const severityDot: Record<SeverityLabel, string> = {
  critical: "bg-destructive",
  high: "bg-primary",
  medium: "bg-warning",
  low: "bg-muted-foreground/60",
  none: "bg-muted-foreground/30",
  unknown: "bg-muted-foreground/30",
};

export function Severity({ severity }: { severity: FindingView["severity"] }) {
  const source = severity.source === "cvss" ? "CVSS " : "";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
      <span className={cn("size-2 rounded-full", severityDot[severity.label])} aria-hidden />
      {severityText[severity.label]}
      {severity.score !== null && (
        <span className="text-muted-foreground">
          {source}
          {severity.score.toFixed(1)}
        </span>
      )}
    </span>
  );
}

export function KevBadge({ kev }: { kev: NonNullable<FindingView["kev"]> }) {
  return (
    <Badge variant="destructive" title={`In CISA's Known Exploited list since ${kev.dateAdded}`}>
      KEV{kev.ransomware ? " · ransomware" : ""}
    </Badge>
  );
}

export function Epss({ epss }: { epss: NonNullable<FindingView["epss"]> }) {
  return (
    <span className="text-xs whitespace-nowrap text-muted-foreground">
      EPSS <span className="text-foreground">{percent(epss.probability)}</span> ·{" "}
      {percentile(epss.percentile)}
    </span>
  );
}

export const tierText: Record<Tier, string> = {
  malicious: "Malicious package",
  kev: "Known exploited",
  leaked_secret: "Leaked secret",
  likely_exploited: "Likely exploited",
  other: "Other",
};

export function NewChip({ children = "New" }: { children?: string }) {
  return (
    <Badge variant="outline" className="border-primary/40 text-primary">
      {children}
    </Badge>
  );
}

const statusStyle: Record<ScanStatus, string> = {
  queued: "text-muted-foreground",
  running: "text-primary",
  done: "text-success",
  failed: "text-destructive",
  cancelled: "text-muted-foreground",
};

const statusText: Record<ScanStatus, string> = {
  queued: "Queued",
  running: "Running",
  done: "Done",
  failed: "Failed",
  cancelled: "Cancelled",
};

export function ScanStatusText({ status }: { status: ScanStatus }) {
  return (
    <span className={cn("text-sm font-medium", statusStyle[status])}>{statusText[status]}</span>
  );
}
