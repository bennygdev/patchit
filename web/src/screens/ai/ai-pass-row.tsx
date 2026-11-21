import type { AiPassStatus, ScanDetail } from "@patchit/core/api/scans";
import {
  AlertCircle,
  CheckCircle2,
  CircleDashed,
  CircleMinus,
  Loader2,
  PauseCircle,
  Sparkles,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useResumeAi, useStopAi } from "@/api/mutations-sources";
import { useProviders } from "@/api/queries";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { ConsentDialog } from "@/screens/ai/consent-dialog";
import {
  EXPLAIN_MORE_UNITS,
  explainMoreLabel,
  passActions,
  passProgress,
  passText,
  remainingOf,
} from "@/screens/ai/pass-text";

function icon(state: AiPassStatus["state"]): ReactNode {
  if (state === "running") return <Loader2 className="size-5 animate-spin text-primary" />;
  if (state === "done") return <CheckCircle2 className="size-5 text-success" />;
  if (state === "failed") return <AlertCircle className="size-5 text-destructive" />;
  if (state === "paused_rate_limit" || state === "stopped")
    return <PauseCircle className="size-5 text-muted-foreground" />;
  if (state === "awaiting_consent") return <Sparkles className="size-5 text-primary" />;
  if (state === "queued") return <CircleDashed className="size-5 text-muted-foreground" />;
  return <CircleMinus className="size-5 text-muted-foreground" />;
}

// The AI pass, one row under the scanners (DESIGN.md §10.7); onChanged follows the stream again
export function AiPassRow({ scan, onChanged }: { scan: ScanDetail; onChanged: () => void }) {
  // Until the scanners finish, the server's pass is a placeholder that hasn't started
  const scanning = scan.status === "queued" || scan.status === "running";
  const ai: AiPassStatus = scanning ? { ...scan.ai, state: "queued", total: 0 } : scan.ai;
  const [consentOpen, setConsentOpen] = useState(false);
  const providers = useProviders();
  const stop = useStopAi();
  const resume = useResumeAi();
  const failure = (stop.error ?? resume.error)?.failure ?? null;
  const busy = stop.isPending || resume.isPending;
  const afterward = { onSuccess: onChanged };
  const providerName = providers.data?.providers.find((p) => p.id === ai.provider)?.name;
  const progress = passProgress(ai);
  const remaining = remainingOf(ai);

  const buttons: Record<ReturnType<typeof passActions>[number], ReactNode> = {
    review: (
      <Button key="review" size="sm" onClick={() => setConsentOpen(true)}>
        Review what will be sent
      </Button>
    ),
    stop: (
      <Button
        key="stop"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => stop.mutate(scan.id, afterward)}
      >
        Stop
      </Button>
    ),
    resume: (
      <Button
        key="resume"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => resume.mutate({ scanId: scan.id, extraUnits: 0 }, afterward)}
      >
        {ai.state === "failed" ? "Try again" : "Resume"}
      </Button>
    ),
    explain_more: (
      <Button
        key="explain_more"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() =>
          resume.mutate({ scanId: scan.id, extraUnits: EXPLAIN_MORE_UNITS }, afterward)
        }
      >
        {explainMoreLabel(remaining)}
      </Button>
    ),
    settings: (
      <Button
        key="settings"
        nativeButton={false}
        size="sm"
        variant="outline"
        render={<a href={href({ name: "settings" })} />}
      >
        Settings
      </Button>
    ),
  };

  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap gap-3 sm:flex-nowrap">
        {icon(ai.state)}
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">AI pass</span>
            {ai.provider && (
              <span className="text-xs break-all text-muted-foreground">
                {providerName ?? ai.provider} · {ai.model}
              </span>
            )}
          </p>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {scanning ? "Queued, after the scanners" : passText(ai, formatTime)}
          </p>
          {progress !== null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full origin-left bg-primary transition-transform"
                style={{ transform: `scaleX(${progress})` }}
              />
            </div>
          )}
        </div>
        <div className="flex w-full flex-wrap items-start gap-2 pl-8 empty:hidden sm:w-auto sm:shrink-0 sm:pl-0">
          {!scanning && passActions(ai).map((a) => buttons[a])}
        </div>
      </div>
      {failure && <Failure failure={failure} />}
      {ai.firstUnitId && (
        <ConsentDialog
          repoId={scan.repoId}
          unitId={ai.firstUnitId}
          purpose="pass"
          open={consentOpen}
          onOpenChange={setConsentOpen}
          onAgreed={onChanged}
        />
      )}
    </li>
  );
}
