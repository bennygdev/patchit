import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

const SHOWN_MS = 2500;

// A quiet "Saved" after a field saves; switches and menus save at once and need none
export function useSaved(): { saved: boolean; flash: () => void } {
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const flash = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setSaved(true);
    timer.current = setTimeout(() => setSaved(false), SHOWN_MS);
  }, []);
  return { saved, flash };
}

// The live region stays mounted; on desktop it keeps its width, so "Saved" moves nothing
export function SavedNote({ saved }: { saved: boolean }) {
  return (
    <span
      role="status"
      className="inline-flex shrink-0 md:min-w-14 items-center gap-1 text-xs text-muted-foreground"
    >
      {saved && (
        <>
          <Check className="size-3.5" aria-hidden />
          Saved
        </>
      )}
    </span>
  );
}
