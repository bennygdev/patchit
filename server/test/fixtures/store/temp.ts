import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store, type StoreOptions } from "../../../src/store/store.ts";
import { ids } from "./examples.ts";

export async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "patchit-store-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

export type Clock = { now: () => Date; set(iso: string): void; advance(ms: number): void };

export function fakeClock(start = "2026-11-21T00:00:00Z"): Clock {
  let current = new Date(start).getTime();
  return {
    now: () => new Date(current),
    set: (iso) => {
      current = new Date(iso).getTime();
    },
    advance: (ms) => {
      current += ms;
    },
  };
}

export function storeOptions(root: string, extra: Partial<StoreOptions> = {}): StoreOptions {
  return {
    root,
    now: fakeClock().now,
    hostname: "test-host",
    pid: 4242,
    instanceId: ids.instance,
    isAlive: () => true,
    ...extra,
  };
}

// Opens a store in a fresh temp data folder and closes it afterwards
export async function withStore<T>(
  run: (store: Store, root: string) => Promise<T>,
  extra: Partial<StoreOptions> = {},
): Promise<T> {
  return withTempDir(async (root) => {
    const opened = await openStore(storeOptions(root, extra));
    if (!opened.ok) throw new Error("the test store didn't open");
    try {
      return await run(opened.store, root);
    } finally {
      await opened.store.close();
    }
  });
}
