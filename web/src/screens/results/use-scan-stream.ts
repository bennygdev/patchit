import type { ScanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useApi } from "@/api/provider";

export type Progress = Extract<ScanEvent, { event: "source.progress" }>["data"];

// Follows a scan's events into one ScanDetail (DESIGN.md §16.10); reopen() after consent
export function useScanStream(scanId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [currentUnitId, setCurrentUnitId] = useState<string | null>(null);
  const [open, setOpen] = useState(true);
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    void generation;
    setOpen(true);
    const apply = (event: ScanEvent) => {
      switch (event.event) {
        case "snapshot":
          setScan(event.data);
          break;
        case "scan.status":
          setScan((s) => s && { ...s, status: event.data.status });
          break;
        case "source.progress":
          setProgress(event.data);
          break;
        case "lane.status":
          setScan(
            (s) =>
              s && {
                ...s,
                lanes: s.lanes.map((l) => (l.lane === event.data.lane ? event.data : l)),
              },
          );
          break;
        case "ai.progress": {
          const { currentUnitId: unit, ...ai } = event.data;
          setCurrentUnitId(unit);
          setScan((s) => s && { ...s, ai });
          break;
        }
        case "scan.done":
          setScan((s) => s && { ...s, status: event.data.status, counts: event.data.counts });
          void queryClient.invalidateQueries();
          break;
        case "stream.end":
          setOpen(false);
          void queryClient.invalidateQueries();
          break;
      }
    };
    return api.watchScan(scanId, apply);
  }, [api, scanId, generation, queryClient]);

  const reopen = useCallback(() => setGeneration((g) => g + 1), []);
  return { scan, progress, currentUnitId, open, reopen };
}
