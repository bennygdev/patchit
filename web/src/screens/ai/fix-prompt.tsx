import type { BatchPromptResponse } from "@patchit/core/api/prompts";
import { AlertTriangle, Download } from "lucide-react";
import { useState } from "react";
import { useBatchPrompts } from "@/api/mutations-results";
import { usePrompt } from "@/api/queries";
import { CodeBlock, CopyButton, Failure } from "@/components/bits";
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
import { PROMPT_CAVEAT, partFileName, partTitle, unitFileName } from "@/screens/ai/prompt-files";

// "Download" is done in the browser from the same text (DESIGN.md §16.12)
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function PromptCaveat() {
  return (
    <p className="flex gap-2 rounded-lg bg-warning/10 p-3 text-sm">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      {PROMPT_CAVEAT}
    </p>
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
    <div className="flex flex-wrap gap-2">
      <CopyButton text={text} label={copyLabel} variant="default" />
      <Button variant="outline" onClick={() => download(name, text)}>
        <Download />
        Download
      </Button>
    </div>
  );
}

// One unit's prompt: copy, download, the caveat, and what was cut to fit (DESIGN.md §9.2, §9.10)
export function UnitPrompt({ repoId, unitId }: { repoId: string; unitId: string }) {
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
      <PromptButtons text={markdown} name={unitFileName(unitId)} copyLabel="Copy prompt" />
      <PromptCaveat />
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
      <CodeBlock text={markdown} label="The fix prompt" />
    </>
  );
}

function BatchParts({ answer }: { answer: BatchPromptResponse }) {
  const count = answer.parts.length;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PromptCaveat />
      {count > 1 && (
        <p className="text-sm text-muted-foreground">
          {plural(answer.unitCount, "unit")} in {count} parts, so each stays small enough to paste.
          Give your agent one part at a time.
        </p>
      )}
      {answer.parts.map((part) => (
        <section key={part.index} className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-medium">{partTitle(part, count)}</h3>
          <PromptButtons
            text={part.markdown}
            name={partFileName(part, count)}
            copyLabel={count === 1 ? "Copy all" : `Copy part ${part.index + 1}`}
          />
          <CodeBlock text={part.markdown} label={partTitle(part, count)} />
        </section>
      ))}
    </div>
  );
}

// Fix prompts for a batch of units in rank order (DESIGN.md §9.9); built when asked, never stored
export function BatchPromptsButton({ repoId, unitIds }: { repoId: string; unitIds: string[] }) {
  const [open, setOpen] = useState(false);
  const batch = useBatchPrompts();
  const start = () => {
    setOpen(true);
    batch.mutate({ repoId, body: { unitIds } });
  };
  return (
    <>
      <Button variant="outline" onClick={start}>
        Fix prompts for {plural(unitIds.length, "unit")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Fix prompts for {plural(unitIds.length, "unit")}</DialogTitle>
            <DialogDescription>
              One prompt per unit of fix, in rank order. Your agent works through them one at a
              time.
            </DialogDescription>
          </DialogHeader>
          {batch.isPending && <LineSkeleton what="the prompts" />}
          {batch.error && <Failure failure={batch.error.failure} />}
          {batch.data && <BatchParts answer={batch.data} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
