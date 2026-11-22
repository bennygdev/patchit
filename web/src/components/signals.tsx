import type { ScanStatus } from "@patchit/core/api/common";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";

export function NewChip({ children = "New" }: { children?: string }) {
  return (
    <Badge variant="outline" className="rounded-full border-foreground/20 text-foreground/75">
      {children}
    </Badge>
  );
}

const statusStyle: Record<ScanStatus, string> = {
  queued: "text-muted-foreground",
  running: "text-foreground",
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
