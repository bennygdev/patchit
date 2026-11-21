import { lane } from "@patchit/core/api/common";
import type { ScanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";

const LANE_ORDER = lane.options;

// Folds one event into the scan the page shows (DESIGN.md §16.10)
export function applyScanEvent(scan: ScanDetail | null, event: ScanEvent): ScanDetail | null {
  switch (event.event) {
    case "snapshot":
      return event.data;
    case "scan.status":
      return scan && { ...scan, status: event.data.status };
    // A queued scan's snapshot has no lanes yet: each lane arrives first as its own event
    case "lane.status": {
      if (!scan) return scan;
      const lanes = [...scan.lanes.filter((l) => l.lane !== event.data.lane), event.data];
      lanes.sort((a, b) => LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane));
      return { ...scan, lanes };
    }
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

// The detail read after scan.done, keeping the AI pass the stream may already have moved on
export function withReadDetail(scan: ScanDetail | null, read: ScanDetail): ScanDetail {
  return scan ? { ...read, ai: scan.ai } : read;
}
