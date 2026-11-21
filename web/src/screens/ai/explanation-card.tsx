import type { Explanation, Exploitability } from "@patchit/core/api/ai";
import type { FindingView, UnitView } from "@patchit/core/api/findings";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useApi } from "@/api/provider";
import { CodeBlock, ErrorText, Failure, UntrustedText } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { ConsentDialog } from "@/screens/ai/consent-dialog";

const exploitText: Record<Exploitability, string> = {
  likely: "Likely exploitable",
  possible: "Possibly exploitable",
  unlikely: "Unlikely to be exploitable",
  unknown: "Exploitability unknown",
};

function WhatWasSent({ repoId, unitId }: { repoId: string; unitId: string }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const sent = useQuery({
    queryKey: ["explanation", repoId, unitId],
    queryFn: () => api.getExplanation(repoId, unitId),
    enabled: open,
  });
  return (
    <div>
      <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {open ? "Hide what was sent" : "What was sent"}
      </Button>
      {open && sent.data?.ok && (
        <CodeBlock text={sent.data.data.sentPayload} label="The payload that was sent" />
      )}
      {open && sent.data && !sent.data.ok && <Failure failure={sent.data.failure} />}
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
  const api = useApi();
  const queryClient = useQueryClient();
  const [consentOpen, setConsentOpen] = useState(false);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const explain = useMutation({
    mutationFn: () =>
      api.explain({ repoId, unitId: unit.unitId, regenerate: explanation !== null }),
    onSuccess: (result) => {
      if (!result.ok) {
        if (result.failure.error.code === "consent_required") return setConsentOpen(true);
        return setFailure(result.failure);
      }
      setFailure(null);
      void queryClient.invalidateQueries();
    },
  });
  const start = async () => {
    setFailure(null);
    const preview = await api.previewAi({ repoId, unitId: unit.unitId });
    if (!preview.ok) return setFailure(preview.failure);
    if (preview.data.consentNeeded) return setConsentOpen(true);
    explain.mutate();
  };

  const mine = explanation?.output?.findings.find((f) => f.fingerprint === finding.fingerprint);
  const label = explanation ? `${explanation.provider} · ${explanation.model}` : null;

  return (
    <section className="rounded-xl border p-4" aria-labelledby={`ai-${unit.unitId}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`ai-${unit.unitId}`} className="flex items-center gap-2 font-medium">
          <Sparkles className="size-4 text-primary" />
          AI explanation
        </h3>
        {explanation && (
          <p className="text-xs text-muted-foreground">
            {label} · {formatDateTime(explanation.createdAt)}
          </p>
        )}
      </div>

      {explain.isPending && <p className="mt-3 text-sm text-muted-foreground">Asking the model…</p>}
      {!explain.isPending && !explanation && (
        <p className="mt-3 text-sm text-muted-foreground">
          Not explained yet. patchit shows you what it sends before the first time.
        </p>
      )}
      {!explain.isPending && explanation?.state === "declined" && (
        <p className="mt-3 text-sm">
          {explanation.declined?.message ??
            "This model declined. Try another model, or copy the fix prompt into your own agent."}
        </p>
      )}
      {!explain.isPending && explanation?.state === "failed" && (
        <ErrorText message={explanation.error?.message ?? "The provider didn't answer."} />
      )}
      {!explain.isPending && explanation?.state === "invalid_output" && (
        <ErrorText message="The model's answer wasn't in the expected shape, so it was thrown away." />
      )}
      {!explain.isPending && explanation?.output && (
        <div className="mt-3 flex flex-col gap-3 text-sm">
          {explanation.state === "stale" && (
            <Badge variant="outline">Out of date: the findings or threat data changed since</Badge>
          )}
          <UntrustedText text={explanation.output.summary} />
          {mine && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs font-medium text-muted-foreground">
                This finding · {exploitText[mine.exploitability]}
              </p>
              <UntrustedText text={mine.risk} className="mt-1" />
              <UntrustedText text={mine.reason} className="mt-1 text-muted-foreground" />
            </div>
          )}
          <div>
            <p className="text-xs font-medium text-muted-foreground">Fix notes</p>
            <UntrustedText text={explanation.output.fixNotes} />
          </div>
          <p className="text-xs text-muted-foreground">
            Confidence: {explanation.output.confidence}. An explanation never changes the rank or
            the fix.
          </p>
        </div>
      )}

      {failure?.error.code === "provider_not_configured" ||
      failure?.error.code === "key_missing" ? (
        <p className="mt-3 text-sm">
          {failure.error.message}{" "}
          <a className="text-primary underline" href={href({ name: "settings" })}>
            Open Settings
          </a>
        </p>
      ) : (
        failure && <Failure failure={failure} />
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={start} disabled={explain.isPending}>
          <RefreshCw />
          {explanation ? "Regenerate" : "Explain"}
        </Button>
        {explanation && <WhatWasSent repoId={repoId} unitId={unit.unitId} />}
      </div>
      <ConsentDialog
        repoId={repoId}
        unitId={unit.unitId}
        open={consentOpen}
        onOpenChange={setConsentOpen}
        onAgreed={() => explain.mutate()}
      />
    </section>
  );
}
