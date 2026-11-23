import type { BatchPromptResponse } from "@patchit/core/api/prompts";
import { PROMPT_CAVEAT } from "@patchit/core/prompts/caveat";
import { cn } from "cn";
import { Check, ChevronDown, ChevronUp, Copy, Download } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useBatchPrompts } from "@/api/mutations-results";
import { usePrompt } from "@/api/queries";
import { CopyButton, Failure } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { plural } from "@/lib/format";
import { saveFile } from "@/lib/save-file";
import {
  copiedText,
  copyAllPlan,
  partFileName,
  partTitle,
  unitFileName,
} from "@/screens/ai/prompt-files";

// "Download" is done in the browser from the same text (DESIGN.md §16.12)
const download = (name: string, text: string) =>
  saveFile(name, new Blob([text], { type: "text/markdown" }));

const PREVIEW_LINES = 14;

// A preview of the prompt that opens in place: no box with its own scroll inside the sheet's
function PromptText({ text, label }: { text: string; label: string }) {
  const [whole, setWhole] = useState(false);
  const id = useId();
  const figure = useRef<HTMLElement>(null);
  const long = text.split("\n").length > PREVIEW_LINES + 2;
  const clipped = long && !whole;
  const toggle = () => {
    if (!whole) return setWhole(true);
    // After Show less, the shorter prompt may sit above the view
    flushSync(() => setWhole(false));
    figure.current?.scrollIntoView({ block: "nearest" });
  };
  return (
    <figure ref={figure} className="grid min-w-0 justify-items-start gap-1.5">
      <figcaption className="sr-only">{label}</figcaption>
      <div className="relative w-full">
        <pre
          id={id}
          className={cn(
            "rounded-lg border bg-sidebar px-3.5 py-3 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap text-foreground/75",
            clipped && "max-h-[calc(14lh+1.5rem)] overflow-hidden",
          )}
        >
          {text}
        </pre>
        {clipped && (
          <div className="pointer-events-none absolute inset-x-px bottom-px h-16 rounded-b-lg bg-linear-to-b from-transparent to-sidebar" />
        )}
      </div>
      {long && (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2"
          aria-expanded={whole}
          aria-controls={id}
          onClick={toggle}
        >
          {whole ? <ChevronUp /> : <ChevronDown />}
          {whole ? "Show less" : "Show the whole prompt"}
        </Button>
      )}
    </figure>
  );
}

function PromptButtons({
  text,
  name,
  copyLabel,
}: {
  text: string;
  name: string;
  copyLabel: string;
}) {
  return (
    <div className="flex shrink-0 flex-wrap gap-2">
      <Button variant="outline" onClick={() => download(name, text)}>
        <Download />
        Download
      </Button>
      <CopyButton text={text} label={copyLabel} variant="default" />
    </div>
  );
}

export function PromptCaveat({ className, text }: { className?: string; text?: string }) {
  return <p className={className ?? "text-[12.5px] text-foreground/75"}>{text ?? PROMPT_CAVEAT}</p>;
}

// One unit's prompt, its note beside Download and Copy, and what was cut (DESIGN.md §9.2, §9.10)
export function UnitPrompt({
  repoId,
  unitId,
  note,
}: {
  repoId: string;
  unitId: string;
  note: string;
}) {
  const prompt = usePrompt(repoId, unitId);
  if (prompt.isPending) return <LineSkeleton what="the prompt" />;
  if (prompt.isError) {
    return (
      <QueryFailure
        failure={prompt.error.failure}
        what="the prompt"
        onRetry={() => prompt.refetch()}
      />
    );
  }
  const { markdown, cut } = prompt.data;
  return (
    <>
      <PromptText text={markdown} label="The fix prompt" />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <PromptCaveat
          text={note}
          className="min-w-0 flex-1 basis-56 text-[12.5px] text-foreground/75"
        />
        <PromptButtons text={markdown} name={unitFileName(unitId)} copyLabel="Copy prompt" />
      </div>
      {cut.length > 0 && (
        <div className="rounded-lg border p-3 text-sm">
          <p className="font-medium">Cut to keep the prompt a size agents take</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {cut.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function BatchParts({ answer }: { answer: BatchPromptResponse }) {
  const count = answer.parts.length;
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <PromptCaveat />
      {answer.parts.map((part) => (
        <section key={part.index} className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">{partTitle(part, count)}</h3>
          <PromptText text={part.markdown} label={partTitle(part, count)} />
          <PromptButtons
            text={part.markdown}
            name={partFileName(part, count)}
            copyLabel={count === 1 ? "Copy all" : `Copy part ${part.index + 1}`}
          />
        </section>
      ))}
    </div>
  );
}

const COPIED_FOR_MS = 2500;

// Built when asked, never stored (DESIGN.md §9.9); a refused clipboard opens the parts instead
export function CopyAllPrompts({ repoId, unitIds }: { repoId: string; unitIds: string[] }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const batch = useBatchPrompts();
  const start = () => {
    setCopied(null);
    batch.mutate(
      { repoId, body: { unitIds } },
      {
        onSuccess: async (answer) => {
          const plan = copyAllPlan(answer);
          if (plan.kind === "none") return;
          if (plan.kind === "copy") {
            try {
              await navigator.clipboard.writeText(plan.text);
              setCopied(copiedText(plan.unitCount));
              setTimeout(() => setCopied(null), COPIED_FOR_MS);
              return;
            } catch {
              // The dialog shows the prompts to copy by hand
            }
          }
          setOpen(true);
        },
        onError: () => setOpen(true),
      },
    );
  };
  const parts = batch.data?.parts.length ?? 0;
  return (
    <>
      <Button variant="outline" onClick={start} disabled={batch.isPending}>
        {copied ? <Check /> : <Copy />}
        {copied ?? (batch.isPending ? "Building prompts…" : "Copy all prompts")}
      </Button>
      <span role="status" className="sr-only">
        {copied ?? ""}
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Fix prompts for {plural(batch.data?.unitCount ?? unitIds.length, "unit")}
            </DialogTitle>
            <DialogDescription>
              {parts > 1
                ? `In ${parts} parts, so each stays small enough to paste. Give your agent one part at a time, in order.`
                : "One prompt per unit of fix, in rank order. Your agent works through them one at a time."}
            </DialogDescription>
          </DialogHeader>
          {batch.error && <Failure failure={batch.error.failure} />}
          {batch.data && <BatchParts answer={batch.data} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
