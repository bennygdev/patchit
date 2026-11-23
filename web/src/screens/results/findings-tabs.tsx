import { type Tab, TAB_ORDER as tabs } from "@patchit/core/findings/tabs";
import type { ComponentProps } from "react";
import { Tabs } from "@/components/ui/tabs";
import { WideTab, WideTabsList } from "@/components/wide-tabs";
import { CopyAllPrompts } from "@/screens/ai/fix-prompt";
import { type CopyAllUnits, copyAllNote } from "@/screens/ai/prompt-files";
import { FindingsToolbar } from "@/screens/results/findings-toolbar";

const tabText: Record<Tab, string> = {
  open: "Open",
  ignored: "Ignored",
  suppressed: "Suppressed in code",
  fixed: "Fixed",
};

// The four tabs with their counts, then Copy all prompts, the filters and the grouping
export function FindingsTabs({
  tab,
  onTab,
  counts,
  repoId,
  copyAll,
  toolbar,
}: {
  tab: Tab;
  onTab: (tab: Tab) => void;
  counts: Record<Tab, number>;
  repoId: string;
  copyAll: CopyAllUnits;
  toolbar: ComponentProps<typeof FindingsToolbar>;
}) {
  const copyAllLine = copyAllNote(copyAll);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={onTab} className="w-full md:w-auto">
          <WideTabsList>
            {tabs.map((t) => (
              <WideTab key={t} value={t} className="max-md:flex-col max-md:gap-0">
                <span className={t === "suppressed" ? "max-md:hidden" : undefined}>
                  {tabText[t]}
                </span>
                {t === "suppressed" && <span className="md:hidden">Suppressed</span>}
                <small className="text-xs text-muted-foreground md:ml-1">{counts[t]}</small>
              </WideTab>
            ))}
          </WideTabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "open" && copyAll.unitIds.length > 0 && (
            <CopyAllPrompts repoId={repoId} unitIds={copyAll.unitIds} />
          )}
          <FindingsToolbar {...toolbar} />
        </div>
      </div>

      {tab === "open" && copyAllLine !== null && (
        <p className="-mt-2 mb-4 text-xs text-muted-foreground md:text-right">{copyAllLine}</p>
      )}
    </>
  );
}
