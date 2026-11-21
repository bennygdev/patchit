import type { FindingDetail } from "@patchit/core/api/findings";
import { EyeOff, Sparkles } from "lucide-react";
import { useState } from "react";
import {
  useDeleteIgnore,
  useDismissSuggestion,
  useResolve,
  useUnresolve,
} from "@/api/mutations-results";
import { useFinding } from "@/api/queries";
import { Failure, OutLink, UntrustedText } from "@/components/bits";
import { NewChip } from "@/components/signals";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import { FixTab } from "@/screens/results/fix-tab";
import { IgnoreForm, justificationText, reasonText } from "@/screens/results/ignore-form";
import { lapseText } from "@/screens/results/ignore-rules";
import { RiskTab } from "@/screens/results/risk-tab";

function osvLink(id: string) {
  return /^(GHSA|CVE|MAL|PYSEC|RUSTSEC|GO)-/.test(id)
    ? `https://osv.dev/vulnerability/${encodeURIComponent(id)}`
    : null;
}

function IgnoreRecord({ f, repoId }: { f: FindingDetail; repoId: string }) {
  const remove = useDeleteIgnore();
  const ignore = f.ignore;
  if (!ignore) return null;
  const lapsed = lapseText(ignore);
  const until =
    ignore.expiry.kind === "date"
      ? `until ${formatDate(ignore.expiry.date)}`
      : ignore.expiry.kind === "fix_available"
        ? "until a fix is available"
        : "with no end date";
  return (
    <div className="rounded-lg border bg-muted/40 p-3 text-sm">
      <p className="font-medium">
        {ignore.active ? "Ignored" : "Ignore lapsed"}: {reasonText[ignore.reason]}, {until}
      </p>
      {!ignore.active && lapsed && (
        <p className="text-muted-foreground">{lapsed}. It's open again.</p>
      )}
      {ignore.justification && (
        <p className="text-muted-foreground">{justificationText[ignore.justification]}</p>
      )}
      {ignore.comment && <UntrustedText text={ignore.comment} className="mt-1" />}
      <p className="mt-1 text-xs text-muted-foreground">
        Set {formatDate(ignore.createdAt)}
        {ignore.fromAiSuggestion && ", from an AI suggestion you confirmed"}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-2"
        onClick={() => remove.mutate({ repoId, ignoreId: ignore.id })}
        disabled={remove.isPending}
      >
        Remove ignore
      </Button>
      {remove.error && <Failure failure={remove.error.failure} />}
    </div>
  );
}

// Screen 5: one finding as a side sheet, deep-linkable, with Risk and Fix tabs
export function FindingSheet({
  repoId,
  fingerprint,
  sinceLabel,
  onClose,
}: {
  repoId: string;
  fingerprint: string;
  sinceLabel: string;
  onClose: () => void;
}) {
  const [ignoring, setIgnoring] = useState<"none" | "manual" | "ai">("none");
  const detail = useFinding(repoId, fingerprint);
  const dismiss = useDismissSuggestion();
  const resolve = useResolve();
  const unresolve = useUnresolve();
  const actionError = dismiss.error ?? resolve.error ?? unresolve.error;
  const f = detail.data?.finding ?? null;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {detail.isPending && (
          <div className="p-4">
            <LineSkeleton what="the finding" />
          </div>
        )}
        {detail.isError && (
          <div className="p-4 pr-12">
            <QueryFailure
              failure={detail.error.failure}
              what="this finding"
              onRetry={() => detail.refetch()}
            />
          </div>
        )}
        {f && (
          <>
            <SheetHeader className="pr-10">
              <SheetTitle className="text-base break-words">{f.title}</SheetTitle>
              <SheetDescription
                render={<div />}
                className="flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                {f.ids.map((id) => {
                  const link = osvLink(id);
                  return link ? (
                    <OutLink key={id} href={link}>
                      <span className="font-mono text-xs">{id}</span>
                    </OutLink>
                  ) : (
                    <span key={id} className="font-mono text-xs">
                      {id}
                    </span>
                  );
                })}
                {f.newSinceLast && <NewChip>New since last scan</NewChip>}
              </SheetDescription>
              {f.package && (
                <p className="font-mono text-xs text-muted-foreground">
                  {f.package.ecosystem} · {f.package.name} {f.package.version}
                  {f.package.fixedVersions.length > 0
                    ? ` → ${f.package.fixedVersions.join(", ")}`
                    : " · no fixed version yet"}
                </p>
              )}
            </SheetHeader>
            <div className="flex flex-col gap-4 px-4 pb-6">
              {f.aiSuggestion && ignoring === "none" && (
                <div className="rounded-lg border border-primary/40 p-3 text-sm">
                  <p className="flex items-center gap-2 font-medium">
                    <Sparkles className="size-4 text-primary" />
                    Provisionally ignored: the AI thinks this is a false positive
                  </p>
                  <UntrustedText
                    text={f.aiSuggestion.reason}
                    className="mt-1 text-muted-foreground"
                  />
                  <p className="mt-1 text-xs text-muted-foreground">
                    It stays open and ranked until you decide.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" onClick={() => setIgnoring("ai")}>
                      Confirm and ignore
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => dismiss.mutate({ repoId, fingerprint: f.fingerprint })}
                    >
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}
              <IgnoreRecord f={f} repoId={repoId} />
              {actionError && <Failure failure={actionError.failure} />}
              {f.suppressedInCode && (
                <p className="rounded-lg border bg-muted/40 p-3 text-sm">
                  Suppressed in code by{" "}
                  <code className="font-mono">{f.suppressedInCode.marker}</code> at{" "}
                  <span className="font-mono">
                    {f.suppressedInCode.path}:{f.suppressedInCode.line}
                  </span>
                  . patchit still shows it, and keeps it out of prompts.
                </p>
              )}
              {f.lifecycle === "not_observed" && (
                <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                  <p>Not seen in the latest scan. Not seen isn't the same as fixed.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => resolve.mutate({ repoId, fingerprints: [f.fingerprint] })}
                  >
                    Mark resolved
                  </Button>
                </div>
              )}
              {f.lifecycle === "resolved" && (
                <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                  <p>Marked resolved. It reopens if a scan sees it again.</p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => unresolve.mutate({ repoId, fingerprint: f.fingerprint })}
                  >
                    Undo resolved
                  </Button>
                </div>
              )}

              {ignoring !== "none" ? (
                <div className="rounded-lg border p-3">
                  <IgnoreForm
                    repoId={repoId}
                    fingerprints={[f.fingerprint]}
                    allowFixAvailable={f.package !== null && !f.package.fixAvailable}
                    fromAiSuggestion={ignoring === "ai"}
                    initialComment={ignoring === "ai" ? (f.aiSuggestion?.reason ?? "") : ""}
                    onDone={() => setIgnoring("none")}
                    onCancel={() => setIgnoring("none")}
                  />
                </div>
              ) : (
                f.triage === "open" &&
                f.rank !== null && (
                  <Button
                    variant="outline"
                    className="self-start"
                    onClick={() => setIgnoring("manual")}
                  >
                    <EyeOff />
                    Ignore…
                  </Button>
                )
              )}

              <Tabs defaultValue="risk">
                <TabsList className="w-full">
                  <TabsTrigger value="risk">Risk</TabsTrigger>
                  <TabsTrigger value="fix">Fix</TabsTrigger>
                </TabsList>
                <TabsContent value="risk" className="pt-3">
                  <RiskTab f={f} repoId={repoId} sinceLabel={sinceLabel} />
                </TabsContent>
                <TabsContent value="fix" className="pt-3">
                  <FixTab f={f} repoId={repoId} />
                </TabsContent>
              </Tabs>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
