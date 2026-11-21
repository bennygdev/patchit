import { lane as laneSchema } from "@patchit/core/api/common";
import { type ScanEvent, scanEvent } from "@patchit/core/api/events";
import type { ScanDetail } from "@patchit/core/api/scans";

export type Subscriber = { send(text: string): void; close(): void };

export type ScanEvents = {
  open(detail: ScanDetail): void;
  publish(scanId: string, event: ScanEvent): void;
  // The stored detail replaces the live one once the scan file is written
  replace(detail: ScanDetail): void;
  end(scanId: string): void;
  live(scanId: string): ScanDetail | null;
  // Sends the snapshot first; null when the scan isn't followed (finished, or unknown)
  subscribe(scanId: string, subscriber: Subscriber): (() => void) | null;
  finished(detail: ScanDetail): string;
};

type Followed = { detail: ScanDetail; subscribers: Set<Subscriber> };

const LANE_ORDER = laneSchema.options;

// DESIGN.md §16.10: one event per frame, with an id that only grows while patchit runs
export function frame(id: number, event: ScanEvent): string {
  return `id: ${id}\nevent: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

function applied(detail: ScanDetail, event: ScanEvent): ScanDetail {
  switch (event.event) {
    case "scan.status":
      return { ...detail, status: event.data.status };
    case "lane.status": {
      const lanes = [...detail.lanes.filter((l) => l.lane !== event.data.lane), event.data];
      lanes.sort((a, b) => LANE_ORDER.indexOf(a.lane) - LANE_ORDER.indexOf(b.lane));
      return { ...detail, lanes };
    }
    case "ai.progress": {
      const { currentUnitId: _current, ...ai } = event.data;
      return { ...detail, ai };
    }
    case "scan.done":
      return { ...detail, status: event.data.status, counts: event.data.counts };
    default:
      return detail;
  }
}

export function createScanEvents(log: (line: string) => void): ScanEvents {
  const followed = new Map<string, Followed>();
  let sequence = 0;

  const send = (f: Followed, event: ScanEvent): void => {
    const text = frame(++sequence, event);
    for (const s of f.subscribers) s.send(text);
  };

  return {
    open(detail) {
      followed.set(detail.id, { detail, subscribers: new Set() });
    },
    publish(scanId, event) {
      const f = followed.get(scanId);
      if (f === undefined) return;
      // Everything sent is checked against the contract the web checks it with
      const checked = scanEvent.safeParse(event);
      if (!checked.success) {
        log(`A ${event.event} event for a scan didn't match its schema and wasn't sent.`);
        return;
      }
      f.detail = applied(f.detail, checked.data);
      send(f, checked.data);
    },
    replace(detail) {
      const f = followed.get(detail.id);
      if (f !== undefined) f.detail = detail;
    },
    end(scanId) {
      const f = followed.get(scanId);
      if (f === undefined) return;
      followed.delete(scanId);
      send(f, { event: "stream.end", data: {} });
      for (const s of f.subscribers) s.close();
    },
    live: (scanId) => followed.get(scanId)?.detail ?? null,
    subscribe(scanId, subscriber) {
      const f = followed.get(scanId);
      if (f === undefined) return null;
      subscriber.send(frame(++sequence, { event: "snapshot", data: f.detail }));
      f.subscribers.add(subscriber);
      return () => f.subscribers.delete(subscriber);
    },
    finished(detail) {
      const snapshot = frame(++sequence, { event: "snapshot", data: detail });
      return `${snapshot}${frame(++sequence, { event: "stream.end", data: {} })}`;
    },
  };
}
