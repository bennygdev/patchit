import { type ScanEvent, scanEvent } from "@patchit/core/api/events";

export type Received = { id: number; event: ScanEvent };

// Reads an SSE body to its end, checking every event against the shared schema
export async function readEvents(
  res: Response,
  onEvent: (e: Received) => void = () => {},
): Promise<{ events: Received[]; pings: number }> {
  const reader = res.body?.getReader();
  if (reader === undefined) throw new Error("no body");
  const decoder = new TextDecoder();
  const events: Received[] = [];
  let pings = 0;
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      end = buffer.indexOf("\n\n");
      if (block.startsWith(":")) {
        pings++;
        continue;
      }
      const field = (name: string) =>
        block
          .split("\n")
          .find((l) => l.startsWith(`${name}: `))
          ?.slice(name.length + 2) ?? "";
      const event = scanEvent.parse({ event: field("event"), data: JSON.parse(field("data")) });
      const received = { id: Number(field("id")), event };
      events.push(received);
      onEvent(received);
    }
  }
  return { events, pings };
}
