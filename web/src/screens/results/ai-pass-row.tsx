import type { AiPassStatus } from "@patchit/core/api/scans";
import {
  CheckCircle2,
  CircleDashed,
  CircleMinus,
  Loader2,
  PauseCircle,
  Sparkles,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import { href } from "@/lib/nav";

function icon(state: AiPassStatus["state"]): ReactNode {
  if (state === "running") return <Loader2 className="size-5 animate-spin text-primary" />;
  if (state === "done") return <CheckCircle2 className="size-5 text-success" />;
  if (state === "paused_rate_limit" || state === "stopped")
    return <PauseCircle className="size-5 text-muted-foreground" />;
  if (state === "awaiting_consent") return <Sparkles className="size-5 text-primary" />;
  if (state === "queued") return <CircleDashed className="size-5 text-muted-foreground" />;
  return <CircleMinus className="size-5 text-muted-foreground" />;
}

function text(ai: AiPassStatus): string {
  const tally = `AI explanations ${ai.done} of ${ai.total}`;
  const extra = [
    ai.declined > 0 ? `${ai.declined} declined` : "",
    ai.failed > 0 ? `${ai.failed} failed` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const withExtra = extra ? `${tally} (${extra})` : tally;
  switch (ai.state) {
    case "off":
      return "Not run: Explain automatically is off in Settings";
    case "no_provider":
      return "Not run: no AI provider chosen";
    case "awaiting_consent":
      return "Waiting for you to check what will be sent";
    case "queued":
      return "Queued, after the scanners";
    case "running":
      return withExtra;
    case "paused_rate_limit":
      return `${withExtra}. Paused by the provider's rate limit until ${ai.pausedUntil ? formatTime(ai.pausedUntil) : "later"}`;
    case "done":
      return ai.total === 0 ? "Nothing to explain" : withExtra;
    case "stopped":
      return `${withExtra}. Stopped`;
    case "failed":
      return `${withExtra}. Stopped: the provider rejected the key`;
  }
}

// The AI pass, one row under the scanners (DESIGN.md §10.7)
export function AiPassRow({
  ai,
  onReview,
  onStop,
  onResume,
}: {
  ai: AiPassStatus;
  onReview: () => void;
  onStop: () => void;
  onResume: () => void;
}) {
  return (
    <li className="flex gap-3 py-3">
      {icon(ai.state)}
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">AI pass</span>
          {ai.provider && (
            <span className="text-xs text-muted-foreground">
              {ai.provider} · {ai.model}
            </span>
          )}
        </p>
        <p className="text-sm text-muted-foreground">{text(ai)}</p>
        {ai.total > 0 && ai.state !== "off" && ai.state !== "no_provider" && (
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full origin-left bg-primary transition-transform"
              style={{ transform: `scaleX(${(ai.done + ai.declined + ai.failed) / ai.total})` }}
            />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-2">
        {ai.state === "awaiting_consent" && (
          <Button size="sm" onClick={onReview}>
            Check what's sent
          </Button>
        )}
        {(ai.state === "running" || ai.state === "queued" || ai.state === "paused_rate_limit") && (
          <Button size="sm" variant="outline" onClick={onStop}>
            Stop
          </Button>
        )}
        {ai.state === "stopped" && (
          <Button size="sm" variant="outline" onClick={onResume}>
            Explain the rest
          </Button>
        )}
        {(ai.state === "off" || ai.state === "no_provider") && (
          <Button
            nativeButton={false}
            size="sm"
            variant="outline"
            render={<a href={href({ name: "settings" })} />}
          >
            Settings
          </Button>
        )}
      </div>
    </li>
  );
}
