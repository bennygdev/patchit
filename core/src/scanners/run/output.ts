import { STDERR_TAIL_BYTES } from "./limits.ts";

export class CappedBuffer {
  readonly #cap: number;
  readonly #chunks: Buffer[] = [];
  #size = 0;
  #crossed = false;

  constructor(cap: number) {
    this.#cap = cap;
  }

  push(chunk: Buffer): boolean {
    if (this.#crossed) return false;
    const room = this.#cap - this.#size;
    if (chunk.length > room) {
      if (room > 0) this.#chunks.push(chunk.subarray(0, room));
      this.#size = this.#cap;
      this.#crossed = true;
      return false;
    }
    this.#chunks.push(chunk);
    this.#size += chunk.length;
    return true;
  }

  bytes(): Buffer {
    return Buffer.concat(this.#chunks, this.#size);
  }
}

// DESIGN.md §5.4: the last 64 KiB of stderr, control characters stripped, for messages
export function stderrTail(stderr: Uint8Array, maxBytes = STDERR_TAIL_BYTES): string {
  let start = Math.max(0, stderr.length - maxBytes);
  while (start > 0 && start < stderr.length && ((stderr[start] ?? 0) & 0xc0) === 0x80) start++;
  return stripControl(new TextDecoder("utf-8").decode(stderr.subarray(start)));
}

const ESC = 0x1b;

export function stripControl(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === ESC) {
      i = escapeEnd(text, i);
    } else if (!isControl(code)) {
      out += text.charAt(i);
    }
  }
  return out;
}

// Returns the index of an escape sequence's last character: CSI, OSC, or ESC and one character.
function escapeEnd(text: string, start: number): number {
  const kind = text.charAt(start + 1);
  if (kind === "[") {
    let i = start + 2;
    while (i < text.length && !isCsiFinal(text.charCodeAt(i))) i++;
    return i;
  }
  if (kind === "]") {
    let i = start + 2;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code === 0x07) return i;
      if (code === ESC && text.charAt(i + 1) === "\\") return i + 1;
      i++;
    }
    return i;
  }
  return start + 1;
}

const isCsiFinal = (code: number) => code >= 0x40 && code <= 0x7e;

// C0 except tab and newline, DEL, C1, and the bidirectional controls that reorder shown text
function isControl(code: number): boolean {
  if (code === 0x09 || code === 0x0a) return false;
  if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  return (
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}
