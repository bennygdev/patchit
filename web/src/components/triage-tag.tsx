import type { FindingView } from "@patchit/core/api/findings";
import type { DoneView } from "@patchit/core/api/triage";
import { cn } from "cn";
import type { ReactNode } from "react";
import { CodeSpans } from "@/components/code-spans";
import { DoneTick, MarkDoneButton } from "@/components/done-tick";
import { TriageStub } from "@/components/triage-stub";
import { Button } from "@/components/ui/button";
import { plainText } from "@/lib/code-spans";

// A finding in the list; the title's link covers the whole tag, and the buttons sit above it
export function TriageTag({
  f,
  href,
  pill,
  ids,
  line,
  done,
  doneLabel,
  onMarkDone,
  onUnmark,
  onFix,
  busy = false,
}: {
  f: Pick<FindingView, "title" | "tier" | "rank" | "epss">;
  href: string;
  pill: string | null;
  ids: ReactNode;
  line: ReactNode;
  done: DoneView | null;
  doneLabel: string;
  onMarkDone?: () => void;
  onUnmark?: () => void;
  onFix?: () => void;
  busy?: boolean;
}) {
  // Done and waiting steps back; still found keeps its colour, as it still needs work
  const waiting = done?.state === "waiting";
  const quiet = waiting || f.rank === null;
  const actions = (!done && onMarkDone) || onFix;
  // DESIGN.md §18: "other" rows are compact, so the ranked tiers above stand out
  const compact = f.tier === "other";
  return (
    <li
      className={cn(
        "relative grid grid-cols-[54px_minmax(0,1fr)] rounded-[10px] border bg-card hover:border-foreground/20",
        actions ? "md:grid-cols-[72px_minmax(0,1fr)_auto]" : "md:grid-cols-[72px_minmax(0,1fr)]",
      )}
    >
      {done && <DoneTick label={doneLabel} confirmed={waiting} onUndo={onUnmark} />}
      <TriageStub
        tier={f.tier}
        rank={f.rank}
        epss={f.epss?.probability ?? null}
        size={compact ? "compact" : "tag"}
        muted={quiet}
      />
      <div
        className={cn(
          "grid min-w-0 content-center pr-3 pl-3.5 md:pr-4 md:pl-[18px]",
          compact ? "gap-[3px] py-2" : "gap-[5px] py-[13px]",
          waiting ? "text-muted-foreground" : "text-foreground/75",
        )}
      >
        <p
          className={cn(
            "flex flex-wrap items-baseline gap-x-2.5 gap-y-1 font-display leading-[1.3] font-semibold",
            compact ? "text-[14.5px]" : "text-[15.5px]",
            waiting ? "text-muted-foreground" : "text-foreground",
          )}
        >
          <a
            href={href}
            className="break-words outline-none after:absolute after:inset-0 after:rounded-[10px] after:outline-offset-2 after:outline-foreground focus-visible:after:outline-2"
          >
            <CodeSpans text={f.title} />
          </a>
          {pill && (
            <span className="rounded-full border border-foreground/20 px-[7px] font-sans text-[11px] font-medium text-foreground/75">
              {pill}
            </span>
          )}
        </p>
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5">{ids}</div>
        {line}
      </div>
      {actions && (
        <div
          className={cn(
            "relative z-10 hidden items-center gap-1 pr-4 md:flex",
            compact ? "py-1.5" : "py-3",
          )}
        >
          {!done && onMarkDone && (
            <MarkDoneButton onClick={onMarkDone} disabled={busy} title={plainText(f.title)} />
          )}
          {onFix && (
            <Button variant="outline" onClick={onFix}>
              Fix<span className="sr-only">: {plainText(f.title)}</span>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
