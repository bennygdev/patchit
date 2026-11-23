import type { FindingsResponse } from "@patchit/core/api/findings";
import { Sparkles } from "lucide-react";
import { plural } from "@/lib/format";

// Above the triage line: missing threat data, and findings the AI provisionally ignored
export function FindingsNotices({
  threat,
  provisional,
  onReview,
}: {
  threat: FindingsResponse["threatAvailable"];
  provisional: number;
  onReview: () => void;
}) {
  // DESIGN.md §3.5: without KEV or EPSS data, tiers 2 and 4 can't be worked out
  const { kev, epss } = threat;
  const missingThreat = !kev && !epss ? "KEV and EPSS" : !kev ? "KEV" : !epss ? "EPSS" : null;
  return (
    <>
      {missingThreat && (
        <p className="mb-4 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
          {missingThreat} not available, so findings are ranked by the other signals. Refresh the
          threat data in Settings.
        </p>
      )}

      {provisional > 0 && (
        <button
          type="button"
          onClick={onReview}
          className="mb-4 flex w-full items-center gap-2 rounded-lg border p-3 text-left text-sm hover:bg-muted/50"
        >
          <Sparkles className="size-4 shrink-0" />
          {plural(provisional, "finding")} provisionally ignored by the AI. They stay open until you
          confirm or dismiss. Review
        </button>
      )}
    </>
  );
}
