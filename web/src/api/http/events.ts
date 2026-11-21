import { type ScanEvent, scanEvent, scanEventName } from "@patchit/core/api/events";
import type { ApiResult, ScanEventListener, StreamStateListener } from "../client.ts";
import { clientFailure } from "../failure.ts";
import type { BugReport } from "./request.ts";

export type EventSourceLike = {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: Event) => void): void;
  close(): void;
};

export type StreamDeps = {
  readonly open: (url: string) => EventSourceLike;
  // GET /api/scans/:scanId, to learn why a stream failed (EventSource can't read the answer)
  readonly probe: () => Promise<ApiResult<unknown>>;
  readonly reportBug: (bug: BugReport) => void;
  readonly wait: (ms: number, run: () => void) => () => void;
};

const CLOSED = 2;
// Browsers retry by themselves about every 3 seconds; after this many, patchit asks why
export const MAX_QUIET_ERRORS = 5;
export const REOPEN_DELAYS_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const;

function parse(name: string, event: Event): ScanEvent | null {
  if (!("data" in event) || typeof event.data !== "string") return null;
  let data: unknown;
  try {
    data = JSON.parse(event.data);
  } catch {
    return null;
  }
  const parsed = scanEvent.safeParse({ event: name, data });
  return parsed.success ? parsed.data : null;
}

// DESIGN.md §16.10: every reconnect starts again with a snapshot, so nothing is replayed here
export function watchEvents(
  url: string,
  deps: StreamDeps,
  listener: ScanEventListener,
  onState: StreamStateListener = () => {},
): () => void {
  let source: EventSourceLike | null = null;
  let stopped = false;
  let quietErrors = 0;
  let reopens = 0;
  let cancelWait: (() => void) | null = null;

  const stop = () => {
    stopped = true;
    source?.close();
    source = null;
    cancelWait?.();
    cancelWait = null;
  };

  const handle = (name: string) => (event: Event) => {
    if (stopped) return;
    const parsed = parse(name, event);
    if (!parsed) {
      deps.reportBug({ route: `GET ${url}`, status: 200, issues: [`event ${name}`] });
      stop();
      onState({ kind: "failed", failure: clientFailure("bad_response", 200) });
      return;
    }
    quietErrors = 0;
    reopens = 0;
    if (parsed.event === "snapshot") onState({ kind: "live" });
    listener(parsed);
    // The server closes after stream.end; without this, EventSource would reconnect
    if (parsed.event === "stream.end" && !stopped) {
      stop();
      onState({ kind: "ended" });
    }
  };

  async function recover() {
    source?.close();
    source = null;
    const probe = await deps.probe();
    if (stopped) return;
    const delay = REOPEN_DELAYS_MS[reopens];
    if (!probe.ok || delay === undefined) {
      stop();
      onState({ kind: "failed", failure: probe.ok ? clientFailure("unreachable") : probe.failure });
      return;
    }
    reopens += 1;
    onState({ kind: "reconnecting" });
    cancelWait = deps.wait(delay, connect);
  }

  const onError = () => {
    if (stopped || !source) return;
    quietErrors += 1;
    if (source.readyState === CLOSED || quietErrors >= MAX_QUIET_ERRORS) void recover();
    else onState({ kind: "reconnecting" });
  };

  function connect() {
    cancelWait = null;
    if (stopped) return;
    quietErrors = 0;
    const next = deps.open(url);
    source = next;
    for (const name of scanEventName.options) next.addEventListener(name, handle(name));
    // The server names every event, so an unnamed one is a bug
    next.addEventListener("message", handle("message"));
    next.addEventListener("error", onError);
  }

  connect();
  return stop;
}
