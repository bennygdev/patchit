import net from "node:net";

export type RawResponse = {
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
};

function dechunk(body: string): string {
  let out = "";
  let rest = body;
  for (;;) {
    const eol = rest.indexOf("\r\n");
    const size = Number.parseInt(rest.slice(0, eol), 16);
    if (eol === -1 || !(size > 0)) return out;
    out += rest.slice(eol + 2, eol + 2 + size);
    rest = rest.slice(eol + 4 + size);
  }
}

function parse(raw: string): RawResponse {
  const split = raw.indexOf("\r\n\r\n");
  const head = split === -1 ? raw : raw.slice(0, split);
  const [statusLine = "", ...lines] = head.split("\r\n");
  const headers = new Map<string, string>();
  for (const line of lines) {
    const colon = line.indexOf(":");
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  const rawBody = split === -1 ? "" : raw.slice(split + 4);
  const body = headers.get("transfer-encoding") === "chunked" ? dechunk(rawBody) : rawBody;
  return { status: Number(statusLine.split(" ")[1]), headers, body };
}

// Bytes as written, so tests can send what fetch won't: no Host, absolute targets, TRACE
export async function rawRequest(
  port: number,
  head: string,
  body: readonly Uint8Array[] = [],
): Promise<RawResponse> {
  const socket = net.connect(port, "127.0.0.1");
  const chunks: Buffer[] = [];
  socket.on("data", (data) => chunks.push(data));
  socket.on("error", () => {});
  const closed = new Promise<void>((resolve) => socket.on("close", () => resolve()));
  socket.write(head.replaceAll("\n", "\r\n"));
  // Writing stops once the server answers, so it isn't reset while it still has bytes to read
  for (const chunk of body) {
    if (socket.destroyed || chunks.length > 0) break;
    if (!socket.write(chunk)) {
      await Promise.race([new Promise((resolve) => socket.once("drain", resolve)), closed]);
    }
  }
  await closed;
  return parse(Buffer.concat(chunks).toString("utf8"));
}
