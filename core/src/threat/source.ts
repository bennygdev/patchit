import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { z } from "zod";
import { type AtomicFs, writeFileAtomic } from "./atomic-write.ts";
import { readCappedBody } from "./capped-body.ts";
import type { CorruptFiles } from "./corrupt.ts";
import { STALE_AFTER_MS, type ThreatLimits } from "./limits.ts";
import type { Validators } from "./meta.ts";
import { errorText, type Result } from "./result.ts";

export type SourceSpec<T, M extends Validators & { fetchedAt: string }> = {
  label: string;
  url: string;
  rawFile: string;
  metaFile: string;
  maxBytes: (limits: ThreatLimits) => number;
  parse: (bytes: Uint8Array, limits: ThreatLimits) => Promise<Result<T>>;
  metaSchema: z.ZodType<M, unknown>;
  toMeta: (data: T, fetchedAt: string, validators: Validators) => M;
};

export type SourceContext = {
  dir: string;
  relDir: string;
  fetch: typeof fetch;
  now: () => number;
  limits: ThreatLimits;
  fs: AtomicFs;
  corrupt: CorruptFiles;
};

export type SourceState<T> = {
  data: T | null;
  fetchedAt: number | null;
  validators: Validators;
  error: string | null;
};

export type RefreshOutcome = "updated" | "not_modified" | "failed";

const NO_VALIDATORS: Validators = { etag: null, lastModified: null };

function isMissing(err: unknown): boolean {
  return err instanceof Error && "code" in err && err.code === "ENOENT";
}

export class ThreatSource<T, M extends Validators & { fetchedAt: string }> {
  readonly #spec: SourceSpec<T, M>;
  readonly #ctx: SourceContext;
  #state: SourceState<T> = { data: null, fetchedAt: null, validators: NO_VALIDATORS, error: null };

  constructor(spec: SourceSpec<T, M>, ctx: SourceContext) {
    this.#spec = spec;
    this.#ctx = ctx;
  }

  get state(): SourceState<T> {
    return this.#state;
  }

  isStale(): boolean {
    if (this.#state.data === null || this.#state.fetchedAt === null) return true;
    const age = this.#ctx.now() - this.#state.fetchedAt;
    return age < 0 || age > STALE_AFTER_MS;
  }

  #path(file: string): string {
    return join(this.#ctx.dir, file);
  }

  #reportCorrupt(file: string): void {
    const at = new Date(this.#ctx.now()).toISOString();
    this.#ctx.corrupt.report(this.#path(file), `${this.#ctx.relDir}/${file}`, at);
  }

  // DESIGN.md §12.5: the cache is checked on every read, and a bad file is reported, never thrown
  async load(): Promise<void> {
    const { rawFile, metaFile, label } = this.#spec;
    const rawPath = this.#path(rawFile);
    let info: Awaited<ReturnType<typeof stat>>;
    let raw: Uint8Array | null = null;
    try {
      info = await stat(rawPath);
      if (info.size <= this.#spec.maxBytes(this.#ctx.limits)) raw = await readFile(rawPath);
    } catch (err) {
      if (!isMissing(err)) {
        this.#state = { ...this.#state, error: `Couldn't read the ${label} cache` };
      }
      return;
    }
    const parsed =
      raw === null
        ? { ok: false as const, error: "larger than the cap" }
        : await this.#spec.parse(raw, this.#ctx.limits);
    if (!parsed.ok) {
      this.#reportCorrupt(rawFile);
      const error = `The cached ${label} file is unreadable (${parsed.error}); the next download replaces it`;
      this.#state = { data: null, fetchedAt: null, validators: NO_VALIDATORS, error };
      return;
    }
    const meta = await this.#readMeta(metaFile);
    this.#state = {
      data: parsed.value,
      fetchedAt: meta === null ? info.mtimeMs : Date.parse(meta.fetchedAt),
      validators:
        meta === null ? NO_VALIDATORS : { etag: meta.etag, lastModified: meta.lastModified },
      error: null,
    };
  }

  async #readMeta(file: string): Promise<M | null> {
    let text: string;
    try {
      text = await readFile(this.#path(file), "utf8");
    } catch (err) {
      if (!isMissing(err)) this.#reportCorrupt(file);
      return null;
    }
    try {
      const parsed = this.#spec.metaSchema.safeParse(JSON.parse(text));
      if (parsed.success) return parsed.data;
    } catch {
      // falls through to the report below
    }
    this.#reportCorrupt(file);
    return null;
  }

  async refresh(signal?: AbortSignal): Promise<RefreshOutcome> {
    const { label, url } = this.#spec;
    const current = this.#state;
    const headers = new Headers();
    if (current.data !== null && current.validators.etag !== null) {
      headers.set("If-None-Match", current.validators.etag);
    }
    if (current.data !== null && current.validators.lastModified !== null) {
      headers.set("If-Modified-Since", current.validators.lastModified);
    }
    let body: Result<Uint8Array>;
    let validators: Validators;
    try {
      const response = await this.#ctx.fetch(url, { headers, signal: signal ?? null });
      if (response.status === 304 && current.data !== null) {
        await response.body?.cancel().catch(() => undefined);
        return await this.#store(current.data, current.validators, null);
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return this.#failed(`${new URL(url).host} answered ${response.status}`);
      }
      validators = {
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
      };
      body = await readCappedBody(response, this.#spec.maxBytes(this.#ctx.limits));
    } catch (err) {
      return this.#failed(`Couldn't download ${label}: ${errorText(err)}`);
    }
    if (!body.ok) return this.#failed(`The ${label} download was refused: ${body.error}`);
    const parsed = await this.#spec.parse(body.value, this.#ctx.limits);
    if (!parsed.ok) return this.#failed(`The ${label} download was refused: ${parsed.error}`);
    return await this.#store(parsed.value, validators, body.value);
  }

  // A failed or corrupt download keeps the previous cache, in memory and on disk (DESIGN.md §7.3)
  #failed(reason: string): RefreshOutcome {
    const kept = this.#state.data === null ? "" : "; the previous data is kept";
    this.#state = { ...this.#state, error: `${reason}${kept}` };
    return "failed";
  }

  async #store(data: T, validators: Validators, raw: Uint8Array | null): Promise<RefreshOutcome> {
    const { rawFile, metaFile, label } = this.#spec;
    const fetchedAt = this.#ctx.now();
    const meta = this.#spec.toMeta(data, new Date(fetchedAt).toISOString(), validators);
    try {
      if (raw !== null) {
        await this.#ctx.corrupt.moveAside(this.#path(rawFile), this.#ctx.fs);
        await writeFileAtomic(this.#path(rawFile), raw, this.#ctx.fs);
      }
      await this.#ctx.corrupt.moveAside(this.#path(metaFile), this.#ctx.fs);
      await writeFileAtomic(
        this.#path(metaFile),
        `${JSON.stringify(meta, null, 2)}\n`,
        this.#ctx.fs,
      );
    } catch (err) {
      return this.#failed(`Couldn't save the ${label} cache: ${errorText(err)}`);
    }
    this.#state = { data, fetchedAt, validators, error: null };
    return raw === null ? "not_modified" : "updated";
  }
}
