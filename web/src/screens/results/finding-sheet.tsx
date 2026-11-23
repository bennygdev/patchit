import type { FindingDetail } from "@patchit/core/api/finding-detail";
import { osvLink } from "@patchit/core/prompts/advisories";
import { Check, EyeOff, Sparkles, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useDeleteIgnore,
  useDismissSuggestion,
  useMarkDone,
  useResolve,
  useUnresolve,
} from "@/api/mutations-results";
import { useFinding } from "@/api/queries";
import { Failure, OutLink, UntrustedText } from "@/components/bits";
import { CodeSpans } from "@/components/code-spans";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { TriageStub } from "@/components/triage-stub";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import { FindingDetails } from "@/screens/results/finding-details";
import { FixSection } from "@/screens/results/fix-section";
import { IgnoreForm, justificationText, reasonText } from "@/screens/results/ignore-form";
import { canWaitForFix, lapseText } from "@/screens/results/ignore-rules";
import { WhyRanked } from "@/screens/results/why-ranked";

const BOX = "rounded-lg border bg-muted/40 p-3 text-sm";

// Only advisory IDs get an osv.dev link; a scanner rule ID has no page there
const advisoryLink = (id: string) =>
  /^(GHSA|CVE|MAL|PYSEC|RUSTSEC|GO)-/.test(id) ? osvLink(id) : null;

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
    <div className={BOX}>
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

function Header({ f, firstScan }: { f: FindingDetail; firstScan: boolean }) {
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)] border-b md:grid-cols-[88px_minmax(0,1fr)]">
      <TriageStub
        tier={f.tier}
        rank={f.rank}
        epss={f.epss?.probability ?? null}
        size="sheet"
        muted={f.rank === null}
      />
      <div className="grid min-w-0 content-center gap-1.5 py-4 pr-12 pl-4 md:pl-[18px]">
        <SheetTitle className="font-display text-lg leading-[1.25] font-[650] break-words">
          <CodeSpans text={f.title} />
        </SheetTitle>
        <SheetDescription
          render={<div />}
          className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-foreground/75"
        >
          {f.ids.map((id) => {
            const link = advisoryLink(id);
            return link ? (
              <OutLink key={id} href={link}>
                <span className="font-mono text-[11.5px]">{id}</span>
              </OutLink>
            ) : (
              <span key={id} className="font-mono text-[11.5px]">
                {id}
              </span>
            );
          })}
          {f.newSinceLast && !firstScan && (
            <span className="rounded-full border border-foreground/20 px-[7px] text-[11px] font-medium">
              New
            </span>
          )}
        </SheetDescription>
      </div>
    </div>
  );
}

// Screen 5: one finding as a side sheet, deep-linkable; Fix on a tag opens it at the fix
export function FindingSheet({
  repoId,
  fingerprint,
  firstScan,
  startAtFix,
  onClose,
}: {
  repoId: string;
  fingerprint: string;
  firstScan: boolean;
  startAtFix: boolean;
  onClose: () => void;
}) {
  const [ignoring, setIgnoring] = useState<"none" | "manual" | "ai">("none");
  const detail = useFinding(repoId, fingerprint);
  const dismiss = useDismissSuggestion();
  const resolve = useResolve();
  const unresolve = useUnresolve();
  const markDone = useMarkDone(repoId);
  const fixHeading = useRef<HTMLHeadingElement>(null);
  const actionError = dismiss.error ?? resolve.error ?? unresolve.error ?? markDone.error;
  const f = detail.data?.finding ?? null;
  const loaded = f !== null;

  // The finding may arrive after the sheet has opened and placed its own focus
  useEffect(() => {
    if (!loaded || !startAtFix) return;
    fixHeading.current?.focus({ preventScroll: true });
    fixHeading.current?.scrollIntoView({ block: "start" });
  }, [loaded, startAtFix]);

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        initialFocus={startAtFix && loaded ? fixHeading : undefined}
        className="gap-0 overflow-y-auto pb-8 data-[side=right]:w-full data-[side=right]:sm:max-w-[30rem] data-[side=right]:md:max-w-[42.5rem]"
      >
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
            <Header f={f} firstScan={firstScan} />
            <div className="grid gap-3 px-4 pt-4 empty:hidden md:px-[18px]">
              {f.aiSuggestion && ignoring === "none" && (
                <div className="rounded-lg border p-3 text-sm">
                  <p className="flex items-center gap-2 font-medium">
                    <Sparkles className="size-4" />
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
                <p className={BOX}>
                  Suppressed in code by{" "}
                  <code className="font-mono">{f.suppressedInCode.marker}</code> at{" "}
                  <span className="font-mono">
                    {f.suppressedInCode.path}:{f.suppressedInCode.line}
                  </span>
                  . patchit still shows it, and keeps it out of prompts.
                </p>
              )}
              {f.done && (
                <p className={BOX}>
                  {f.done.state === "waiting"
                    ? `Marked done on ${formatDate(f.done.markedAt)}. The next scan checks it.`
                    : "Still found in the last scan. Check the fix, or unmark it."}
                </p>
              )}
              {f.lifecycle === "not_observed" && (
                <div className={BOX}>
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
                <div className={BOX}>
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
                    allowFixAvailable={canWaitForFix([f])}
                    fromAiSuggestion={ignoring === "ai"}
                    initialComment={ignoring === "ai" ? (f.aiSuggestion?.reason ?? "") : ""}
                    onDone={() => setIgnoring("none")}
                    onCancel={() => setIgnoring("none")}
                  />
                </div>
              ) : (
                f.triage === "open" &&
                f.rank !== null && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      disabled={markDone.isPending}
                      onClick={() =>
                        markDone.mutate({ fingerprint: f.fingerprint, done: f.done === null })
                      }
                    >
                      {f.done ? <Undo2 /> : <Check />}
                      {f.done ? "Unmark done" : "Mark done"}
                    </Button>
                    <Button variant="outline" onClick={() => setIgnoring("manual")}>
                      <EyeOff />
                      Ignore…
                    </Button>
                  </div>
                )
              )}
            </div>
            <WhyRanked f={f} />
            <FixSection f={f} repoId={repoId} headingRef={fixHeading} />
            <FindingDetails f={f} repoId={repoId} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
