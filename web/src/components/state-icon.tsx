import type { LaneState } from "@patchit/core/api/common";
import { cn } from "cn";
import {
  CheckCircle2,
  CircleDashed,
  CircleMinus,
  Loader2,
  type LucideIcon,
  XCircle,
} from "lucide-react";

const look: Record<LaneState, { Icon: LucideIcon; tone: string }> = {
  queued: { Icon: CircleDashed, tone: "text-muted-foreground" },
  running: { Icon: Loader2, tone: "animate-spin text-primary" },
  done: { Icon: CheckCircle2, tone: "text-success" },
  failed: { Icon: XCircle, tone: "text-destructive" },
  not_checked: { Icon: CircleMinus, tone: "text-muted-foreground" },
};

// A scan lane's or a tool's state as one icon; the size comes from the screen
export function StateIcon({ state, className }: { state: LaneState; className?: string }) {
  const { Icon, tone } = look[state];
  return <Icon className={cn("shrink-0", tone, className)} />;
}
