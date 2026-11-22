import type { Explanation, Exploitability } from "@patchit/core/api/ai";
import type { FindingView, UnitView } from "@patchit/core/api/findings";
import { RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import { useExplain } from "@/api/mutations-results";
import { useExplanation, useProviders } from "@/api/queries";
import { ErrorText, Failure, UntrustedText } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { ConsentDialog } from "@/screens/ai/consent-dialog";
import { SentText } from "@/screens/ai/sent-text";

const exploitText: Record<Exploitability, string> = {
  likely: "Likely exploitable",
  possible: "Possibly exploitable",
  unlikely: "Unlikely to be exploitable",
  unknown: "Exploitability unknown",
};

// DESIGN.md §10.5: the note a training-tier payload carries
const TRAINING_NOTE =
  "Only package and advisory data was sent, because this provider may train on it. A paid key or a local model gives a fuller explanation.";

const INVALID_TEXT =
  "The model's answer wasn't in the expected form, so it was thrown away. Try again, or try another model.";

function declinedText(e: Explanation): string {
  if (e.declined) return e.declined.message;
  return "This model declined. Try another model, or copy the fix prompt into your own agent.";
}

function WhatWasSent({ repoId, unitId }: { repoId: string; unitId: string }) {
  const sent = useExplanation(repoId, unitId);
  if (sent.isPending) return <p className="mt-2 text-sm text-muted-foreground">Loading…</p>;
  if (sent.isError) return <Failure failure={sent.error.failure} />;
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-1">
      <p className="text-xs text-muted-foreground">
        Exactly as sent, with system prompt version {sent.data.sentSystemPromptVersion}
      </p>
      <SentText text={sent.data.sentPayload} label="The payload that was sent" />
    </div>
  );
}

function Output({ e, finding }: { e: Explanation; finding: FindingView }) {
  const output = e.output;
  if (!output) return null;
  const mine = output.findings.find((f) => f.fingerprint === finding.fingerprint);
  return (
    <div className="mt-3 flex flex-col gap-3 text-sm">
      {e.state === "stale" && (
        <Badge variant="outline" className="h-auto whitespace-normal">
          Out of date: the findings, threat data or model changed since. Regenerate to update it.
        </Badge>
      )}
      <UntrustedText text={output.summary} />
      {mine && (
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="text-xs font-medium text-muted-foreground">
            This finding · {exploitText[mine.exploitability]}
            {mine.likelyFalsePositive && " · Likely a false positive"}
          </p>
          <UntrustedText text={mine.risk} className="mt-1" />
          <UntrustedText text={mine.reason} className="mt-1 text-muted-foreground" />
        </div>
      )}
      <div>
        <p className="text-xs font-medium text-muted-foreground">Fix notes</p>
        <UntrustedText text={output.fixNotes} />
      </div>
      <p className="text-xs text-muted-foreground">
        Confidence: {output.confidence}. An explanation never changes the rank or the fix.
      </p>
    </div>
  );
}

// DESIGN.md §10.10: AI output is labelled, shown as plain text, and changes nothing by itself
export function ExplanationCard({
  repoId,
  unit,
  explanation,
  finding,
}: {
  repoId: string;
  unit: UnitView;
  explanation: Explanation | null;
  finding: FindingView;
}) {
  const [consentOpen, setConsentOpen] = useState(false);
  const [showSent, setShowSent] = useState(false);
  const explain = useExplain(repoId, unit.unitId);
  const providers = useProviders();
  const failure = explain.error?.failure ?? null;
  // The server refuses a send without consent, and the dialog opens on that answer (§10.6)
  const run = () =>
    explain.mutate(
      { regenerate: explanation !== null, checkFirst: false },
      {
        onSuccess: (outcome) => {
          if (outcome.kind === "consent_needed") setConsentOpen(true);
        },
      },
    );

  const e = explanation;
  const providerName = providers.data?.providers.find((p) => p.id === e?.provider)?.name;
  const busy = explain.isPending;
  const code = failure?.error.code;
  const settingsProblem = code === "provider_not_configured" || code === "key_missing";

  return (
    <section className="rounded-xl border p-4" aria-labelledby={`ai-${unit.unitId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`ai-${unit.unitId}`} className="flex items-center gap-2 font-medium">
          <Sparkles className="size-4 text-primary" />
          AI explanation
        </h3>
        {e && (
          <p className="text-xs break-words text-muted-foreground">
            {providerName ?? e.provider} · <span className="break-all">{e.model}</span> ·{" "}
            {formatDateTime(e.createdAt)}
          </p>
        )}
      </div>

      {busy && (
        <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">
          Asking the model…
        </p>
      )}
      {!busy && !e && (
        <p className="mt-3 text-sm text-muted-foreground">
          Not explained yet. patchit shows you what it sends before the first time.
        </p>
      )}
      {!busy && e?.state === "declined" && <p className="mt-3 text-sm">{declinedText(e)}</p>}
      {!busy && e?.state === "failed" && (
        <div className="mt-3">
          <ErrorText message={e.error?.message ?? "The provider didn't answer."} />
        </div>
      )}
      {!busy && e?.state === "invalid_output" && (
        <div className="mt-3">
          <ErrorText message={e.error?.message ?? INVALID_TEXT} />
        </div>
      )}
      {e && <Output e={e} finding={finding} />}
      {e?.trainsOnInput && <p className="mt-3 text-xs text-muted-foreground">{TRAINING_NOTE}</p>}

      {failure && settingsProblem ? (
        <p className="mt-3 text-sm">
          {failure.error.message}{" "}
          <a className="underline underline-offset-4" href={href({ name: "settings" })}>
            Open Settings
          </a>
        </p>
      ) : (
        failure && (
          <div className="mt-3 flex flex-col gap-1">
            <Failure failure={failure} />
            {e?.output && (
              <p className="text-xs text-muted-foreground">
                The explanation above is the last one that worked.
              </p>
            )}
          </div>
        )
      )}

      <div className="mt-3 flex flex-wrap items-start gap-2">
        <Button variant="outline" size="sm" onClick={run} disabled={busy}>
          {e ? <RefreshCw /> : <Sparkles />}
          {e ? "Regenerate" : "Explain"}
        </Button>
        {e && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowSent((o) => !o)}
            aria-expanded={showSent}
          >
            {showSent ? "Hide what was sent" : "What was sent"}
          </Button>
        )}
      </div>
      {e && showSent && <WhatWasSent repoId={repoId} unitId={unit.unitId} />}
      <ConsentDialog
        repoId={repoId}
        unitId={unit.unitId}
        purpose="explain"
        open={consentOpen}
        onOpenChange={setConsentOpen}
        onAgreed={run}
      />
    </section>
  );
}
