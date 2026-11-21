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
import { canWaitForFix, resolvable } from "@/screens/results/ignore-rules";

// What a bulk action works on is always named, never "all" without a number (DESIGN.md §16.11)
export function BulkBar({
  repoId,
  tab,
  selected,
  scope,
  onClear,
  onResolved,
}: {
  repoId: string;
  tab: Tab;
  selected: FindingView[];
  scope: string;
  onClear: () => void;
  onResolved: (fingerprints: string[]) => void;
}) {
  const [ignoreOpen, setIgnoreOpen] = useState(false);
  const fingerprints = selected.map((f) => f.fingerprint);
  const unitIds = [...new Set(selected.filter((f) => f.rank !== null).map((f) => f.unitId))];
  const toResolve = resolvable(selected);

  const resolve = useResolve();
  const failure = resolve.error?.failure ?? null;
  const markResolved = () =>
    resolve.mutate(
      { repoId, fingerprints: toResolve.map((f) => f.fingerprint) },
      {
        onSuccess: (data) => {
          onResolved(data.resolved);
          onClear();
        },
      },
    );

  if (selected.length === 0) return null;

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
          disabled={toResolve.length === 0 || resolve.isPending}
        >
          {toResolve.length === 0
            ? "Already resolved"
            : `Mark ${plural(toResolve.length, "finding")} resolved`}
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
            allowFixAvailable={canWaitForFix(selected)}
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
