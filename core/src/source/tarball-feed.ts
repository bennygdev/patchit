import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";

export type TarballInput = AsyncIterable<Uint8Array> | Uint8Array;

export type FeedOutcome = "done" | "stopped" | "too_large" | "read_failed" | "bad_archive";

export type FeedTarget = {
  // DESIGN.md §6.5: the cap on uncompressed bytes, headers and padding included
  maxBytes: number;
  // Handles the next uncompressed bytes; nothing more is read until it's done, and false stops
  take(chunk: Uint8Array): Promise<boolean>;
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

// DESIGN.md §6.1: the download streams through gunzip, counted as it goes
export async function feedTarball(input: TarballInput, target: FeedTarget): Promise<FeedOutcome> {
  const state: { bytes: number; early: FeedOutcome | null } = { bytes: 0, early: null };
  const consume = async (inflated: AsyncIterable<Buffer>) => {
    for await (const chunk of inflated) {
      state.bytes += chunk.length;
      if (state.bytes > target.maxBytes) {
        state.early = "too_large";
        return;
      }
      if (!(await target.take(chunk))) {
        state.early = "stopped";
        return;
      }
    }
  };
  try {
    await pipeline(Readable.from(chunksOf(input)), createGunzip(), consume);
  } catch (error) {
    if (state.early !== null) return state.early;
    return error instanceof SourceReadError ? "read_failed" : "bad_archive";
  }
  return state.early ?? "done";
}
