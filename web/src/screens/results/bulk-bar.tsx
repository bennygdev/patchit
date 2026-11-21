import type { FindingView } from "@patchit/core/api/findings";
import { useState } from "react";
import { useBatchPrompts, useResolve } from "@/api/mutations-results";
import { CopyButton, Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Tab } from "@/lib/findings";
import { plural } from "@/lib/format";
import { PROMPT_CAVEAT } from "@/screens/results/fix-tab";
import { IgnoreForm } from "@/screens/results/ignore-form";

// What a bulk action works on is always named, never "all" without a number (DESIGN.md §16.11)
export function BulkBar({
  repoId,
  tab,
  selected,
  scope,
  onClear,
}: {
  repoId: string;
  tab: Tab;
  selected: FindingView[];
  scope: string;
  onClear: () => void;
}) {
  const [ignoreOpen, setIgnoreOpen] = useState(false);
  const [prompt, setPrompt] = useState<string | null>(null);
  const fingerprints = selected.map((f) => f.fingerprint);
  const unitIds = [...new Set(selected.filter((f) => f.rank !== null).map((f) => f.unitId))];

  const batch = useBatchPrompts();
  const resolve = useResolve();
  const failure = (batch.error ?? resolve.error)?.failure ?? null;
  const copyPrompts = () =>
    batch.mutate(
      { repoId, body: { unitIds } },
      { onSuccess: (data) => setPrompt(data.parts.map((p) => p.markdown).join("\n\n")) },
    );
  const markResolved = () => resolve.mutate({ repoId, fingerprints }, { onSuccess: onClear });

  if (selected.length === 0) return null;
  const allowFixAvailable = selected.every((f) => f.package !== null && !f.package.fixAvailable);

  return (
    <div className="sticky bottom-20 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-xl border bg-popover p-3 shadow-lg md:bottom-4">
      <span className="mr-auto text-sm font-medium">Selected: {scope}</span>
      {tab === "open" && (
        <>
          <Button onClick={() => setIgnoreOpen(true)}>
            Ignore {plural(selected.length, "finding")}
          </Button>
          {unitIds.length > 0 && (
            <Button variant="outline" onClick={copyPrompts}>
              Fix prompts for {plural(unitIds.length, "unit")}
            </Button>
          )}
        </>
      )}
      {tab === "fixed" && (
        <Button
          variant="outline"
          onClick={markResolved}
          disabled={!selected.every((f) => f.lifecycle === "not_observed")}
        >
          Mark {plural(selected.length, "finding")} resolved
        </Button>
      )}
      <Button variant="ghost" onClick={onClear}>
        Clear
      </Button>
      {failure && <Failure failure={failure} />}

      <Dialog open={ignoreOpen} onOpenChange={setIgnoreOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ignore {scope}</DialogTitle>
            <DialogDescription>
              One ignore is made for each finding. Nothing wider: no rule or repository ignores.
            </DialogDescription>
          </DialogHeader>
          <IgnoreForm
            repoId={repoId}
            fingerprints={fingerprints}
            allowFixAvailable={allowFixAvailable}
            onDone={() => {
              setIgnoreOpen(false);
              onClear();
            }}
            onCancel={() => setIgnoreOpen(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={prompt !== null} onOpenChange={(open) => !open && setPrompt(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Fix prompts for {plural(unitIds.length, "unit")}</DialogTitle>
            <DialogDescription>{PROMPT_CAVEAT}</DialogDescription>
          </DialogHeader>
          {prompt && (
            <>
              <CopyButton text={prompt} label="Copy all" variant="default" />
              <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs whitespace-pre">
                {prompt}
              </pre>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
