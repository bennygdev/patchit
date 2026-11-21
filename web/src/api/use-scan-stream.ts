import type { ScanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import type { StreamState } from "./client.ts";
import { useApi } from "./provider.tsx";
import { queryKeys } from "./query-keys.ts";
import { applyScanEvent, withReadDetail } from "./scan-event.ts";

export type Progress = Extract<ScanEvent, { event: "source.progress" }>["data"];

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
    let closed = false;
    // DESIGN.md §16.10: scan.done carries only status and counts, so the rest is read again
    const reread = async () => {
      const read = await api.getScan(scanId);
      if (closed || !read.ok) return;
      setScan((s) => withReadDetail(s, read.data.scan));
    };
    const apply = (event: ScanEvent) => {
      if (event.event === "source.progress") setProgress(event.data);
      if (event.event === "ai.progress") setCurrentUnitId(event.data.currentUnitId);
      if (event.event === "scan.done" || event.event === "stream.end") refresh();
      setScan((s) => applyScanEvent(s, event));
      if (event.event === "scan.done") void reread();
    };
    const stop = api.watchScan(scanId, apply, setState);
    return () => {
      closed = true;
      stop();
    };
  }, [api, scanId, generation, queryClient]);

  const reopen = useCallback(() => setGeneration((g) => g + 1), []);
  return { scan, progress, currentUnitId, state, reopen };
}
