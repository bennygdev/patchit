import type { FindingView } from "@patchit/core/api/findings";
import { useState } from "react";
import { useResolve } from "@/api/mutations-results";
import { Failure } from "@/components/bits";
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
import { BatchPromptsButton } from "@/screens/ai/fix-prompt";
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
  const fingerprints = selected.map((f) => f.fingerprint);
  const unitIds = [...new Set(selected.filter((f) => f.rank !== null).map((f) => f.unitId))];

  const resolve = useResolve();
  const failure = resolve.error?.failure ?? null;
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
          {unitIds.length > 0 && <BatchPromptsButton repoId={repoId} unitIds={unitIds} />}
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
    </div>
  );
}
