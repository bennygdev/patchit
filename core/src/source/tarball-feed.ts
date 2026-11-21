import { type EventEmitter, once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

export type TarballInput = AsyncIterable<Uint8Array> | Uint8Array;

export type FeedOutcome = "done" | "stopped" | "too_large" | "read_failed" | "bad_archive";

export type FeedParser = EventEmitter & { write(chunk: Buffer): boolean };

export type FeedTarget = {
  parser: FeedParser;
  // DESIGN.md §6.5: the cap on uncompressed bytes, headers and padding included
  maxBytes: number;
  stopped: Promise<void>;
  isStopped(): boolean;
  sawEnd(): boolean;
};

class SourceReadError extends Error {}

async function* chunksOf(input: TarballInput): AsyncGenerator<Uint8Array> {
  if (input instanceof Uint8Array) {
    yield input;
    return;
  }
  try {
    yield* input;
  } catch (error) {
    throw new SourceReadError("the tarball stream failed", { cause: error });
  }
}

// DESIGN.md §6.1: the download streams through gunzip into node-tar's parser, counted as it goes
export async function feedTarball(input: TarballInput, target: FeedTarget): Promise<FeedOutcome> {
  const state: { bytes: number; early: FeedOutcome | null } = { bytes: 0, early: null };
  const consume = async (inflated: AsyncIterable<Buffer>) => {
    for await (const chunk of inflated) {
      state.bytes += chunk.length;
      if (state.bytes > target.maxBytes) {
        state.early = "too_large";
        return;
      }
      if (target.isStopped()) {
        state.early = "stopped";
        return;
      }
      // After the end-of-archive blocks, the rest is read and counted, never parsed
      if (target.sawEnd()) continue;
      if (!target.parser.write(chunk)) {
        await Promise.race([once(target.parser, "drain"), target.stopped]);
      }
    }
  };
  try {
    await pipeline(Readable.from(chunksOf(input)), createGunzip(), consume);
  } catch (error) {
    if (state.early !== null) return state.early;
    if (target.isStopped()) return "stopped";
    return error instanceof SourceReadError ? "read_failed" : "bad_archive";
  }
  return state.early ?? "done";
}
