import type { ScanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { StreamState } from "./client.ts";
import { useApi } from "./provider.tsx";
import { queryKeys } from "./query-keys.ts";

export type Progress = Extract<ScanEvent, { event: "source.progress" }>["data"];

function applyEvent(scan: ScanDetail | null, event: ScanEvent): ScanDetail | null {
  switch (event.event) {
    case "snapshot":
      return event.data;
    case "scan.status":
      return scan && { ...scan, status: event.data.status };
    case "lane.status":
      return (
        scan && {
          ...scan,
          lanes: scan.lanes.map((l) => (l.lane === event.data.lane ? event.data : l)),
        }
      );
    case "ai.progress": {
      const { currentUnitId: _, ...ai } = event.data;
      return scan && { ...scan, ai };
    }
    case "scan.done":
      return scan && { ...scan, status: event.data.status, counts: event.data.counts };
    default:
      return scan;
  }
}

// Follows a scan's events into one ScanDetail (DESIGN.md §16.10); reopen() after consent
export function useScanStream(scanId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [scan, setScan] = useState<ScanDetail | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [currentUnitId, setCurrentUnitId] = useState<string | null>(null);
  const [state, setState] = useState<StreamState>({ kind: "reconnecting" });
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    void generation;
    const refresh = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.repos });
      void queryClient.invalidateQueries({ queryKey: queryKeys.scans });
    };
    const apply = (event: ScanEvent) => {
      if (event.event === "source.progress") setProgress(event.data);
      if (event.event === "ai.progress") setCurrentUnitId(event.data.currentUnitId);
      if (event.event === "scan.done" || event.event === "stream.end") refresh();
      setScan((s) => applyEvent(s, event));
    };
    return api.watchScan(scanId, apply, setState);
  }, [api, scanId, generation, queryClient]);

  const reopen = useCallback(() => setGeneration((g) => g + 1), []);
  return { scan, progress, currentUnitId, state, reopen };
}
