import { readFileSync } from "node:fs";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FIXTURES = join(import.meta.dirname, "..", "..", "test", "fixtures", "threat");
export const kevFixture = (): Uint8Array => readFileSync(join(FIXTURES, "kev.json"));
export const epssFixture = (): Uint8Array => readFileSync(join(FIXTURES, "epss.csv.gz"));

export type Call = { url: string; headers: Headers };
export type Answer = Response | Error | (() => Response | Promise<Response>);

// Answers each request with the next queued answer; an Error stands for no network
export function fakeFetch(...answers: Answer[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...answers];
  const fn: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, headers: new Headers(init?.headers) });
    const next = queue.shift();
    if (next === undefined) throw new Error("unexpected request in the test");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  };
  return { fetch: fn, calls };
}

export function ok200(body: Uint8Array | string, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    status: 200,
    headers,
  });
}

export function offline(): Error {
  return new TypeError("fetch failed: getaddrinfo ENOTFOUND");
}

export async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "patchit-threat-"));
  try {
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// A missing meta file falls back to the cache's mtime, so tests set it to the fake clock's time
export async function stampCache(dataDir: string, ms: number): Promise<void> {
  const at = new Date(ms);
  for (const name of ["kev.json", "kev.meta.json", "epss.csv.gz", "epss.meta.json"]) {
    await utimes(join(dataDir, "cache", "threat", name), at, at);
  }
}

export class Clock {
  ms = Date.parse("2026-11-21T03:00:00.000Z");
  readonly now = (): number => this.ms;
  advanceHours(hours: number): void {
    this.ms += hours * 60 * 60 * 1000;
  }
}
