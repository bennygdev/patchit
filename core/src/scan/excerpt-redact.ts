import { REDACT_INPUT_MAX, type Redaction } from "../scanners/betterleaks/redact.ts";
import type { ExcerptFile } from "./excerpt-file.ts";

const BATCH_BYTES = REDACT_INPUT_MAX - 64 * 1024;

// One slot per line sent; null is the blank line between runs, so no pattern spans two
type Slot = { readonly file: ExcerptFile; readonly line: number } | null;

function batchesOf(files: readonly ExcerptFile[]): Slot[][] {
  const batches: Slot[][] = [];
  let current: Slot[] = [];
  let bytes = 0;
  const push = (slot: Slot, size: number) => {
    if (current.length > 0 && bytes + size > BATCH_BYTES) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(slot);
    bytes += size;
  };
  for (const file of files) {
    for (const [a, b] of file.runs) {
      push(null, 1);
      for (let n = a; n <= b; n++) {
        push({ file, line: n }, Buffer.byteLength(file.lines.get(n) ?? "", "utf8") + 1);
      }
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

// DESIGN.md §10.4 step 2, in as few runs as fit; false means the scan was cancelled
export async function redactBatches(
  files: readonly ExcerptFile[],
  redact: (text: string) => Promise<Redaction>,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  for (const batch of batchesOf(files)) {
    const texts = batch.map((slot) =>
      slot === null ? "" : (slot.file.lines.get(slot.line) ?? ""),
    );
    const result = await redact(texts.join("\n"));
    if (signal?.aborted) return false;
    const out = result.ok ? result.text.split("\n") : null;
    if (out === null || out.length !== texts.length) {
      for (const slot of batch) if (slot !== null) slot.file.failed = true;
      continue;
    }
    batch.forEach((slot, i) => {
      if (slot !== null) slot.file.lines.set(slot.line, out[i] ?? "");
    });
  }
  return true;
}
