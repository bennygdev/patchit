import { z } from "zod";
import { emptyBody, findingCounts, isoTime, scanStatus, unitId } from "./common.ts";
import { aiPassStatus, laneStatus, scanDetail } from "./scans.ts";

// DESIGN.md §16.10: each SSE event name and its data
export const scanEventData = {
  snapshot: scanDetail,
  "scan.status": z.strictObject({ status: scanStatus, at: isoTime }),
  "source.progress": z.strictObject({
    phase: z.enum(["download", "extract", "clone", "stage", "upload"]),
    bytes: z.int().min(0),
    entries: z.int().min(0),
    totalBytes: z.int().min(0).nullable(),
  }),
  "lane.status": laneStatus,
  "ai.progress": aiPassStatus.extend({ currentUnitId: unitId.nullable() }),
  "scan.done": z.strictObject({ status: scanStatus, counts: findingCounts.nullable() }),
  "stream.end": emptyBody,
} as const;

export const scanEventName = z.enum([
  "snapshot",
  "scan.status",
  "source.progress",
  "lane.status",
  "ai.progress",
  "scan.done",
  "stream.end",
]);
export type ScanEventName = z.infer<typeof scanEventName>;

export const scanEvent = z.discriminatedUnion("event", [
  z.strictObject({ event: z.literal("snapshot"), data: scanEventData.snapshot }),
  z.strictObject({ event: z.literal("scan.status"), data: scanEventData["scan.status"] }),
  z.strictObject({ event: z.literal("source.progress"), data: scanEventData["source.progress"] }),
  z.strictObject({ event: z.literal("lane.status"), data: scanEventData["lane.status"] }),
  z.strictObject({ event: z.literal("ai.progress"), data: scanEventData["ai.progress"] }),
  z.strictObject({ event: z.literal("scan.done"), data: scanEventData["scan.done"] }),
  z.strictObject({ event: z.literal("stream.end"), data: scanEventData["stream.end"] }),
]);
export type ScanEvent = z.infer<typeof scanEvent>;
