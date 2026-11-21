import { createGunzip } from "node:zlib";
import { z } from "zod";
import { isCveId } from "./cve.ts";
import type { ThreatLimits } from "./limits.ts";
import { errorText, fail, ok, type Result } from "./result.ts";

export type EpssEntry = { probability: number; percentile: number; scoreDate: string };

export type EpssData = {
  modelVersion: string;
  scoreDate: string;
  get(cve: string): EpssEntry | null;
  size: number;
};

// The file gives a time; patchit keeps its UTC date, as the scan files and the API store it
const firstLineSchema = z.object({
  modelVersion: z.string().regex(/^[\w.-]{1,64}$/),
  scoreDate: z.iso
    .datetime({ offset: true })
    .transform((time) => new Date(time).toISOString().slice(0, 10)),
});

// FIRST's files use plain decimals and sometimes exponents, such as 9e-05
const score = z
  .string()
  .regex(/^\d{1,3}(?:\.\d{1,20})?(?:[eE][-+]?\d{1,3})?$/)
  .transform(Number)
  .pipe(z.number().min(0).max(1));

const rowSchema = z.tuple([z.string().refine(isCveId), score, score]);

const HEADER = "cve,epss,percentile";

class Rows {
  readonly index = new Map<string, number>();
  readonly probability: number[] = [];
  readonly percentile: number[] = [];
}

type LineState = { line: number; first: z.infer<typeof firstLineSchema> | null; rows: Rows };

function readLine(raw: string, state: LineState, limits: ThreatLimits): string | null {
  const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
  const line = state.line++;
  if (line === 0) {
    const match = /^#model_version:([^,]*),score_date:(.*)$/.exec(text);
    const parsed = firstLineSchema.safeParse({ modelVersion: match?.[1], scoreDate: match?.[2] });
    if (!parsed.success) return "the first line isn't #model_version:…,score_date:…";
    state.first = parsed.data;
    return null;
  }
  if (line === 1) return text === HEADER ? null : `the header isn't ${HEADER}`;
  if (text === "") return null;
  const parsed = rowSchema.safeParse(text.split(","));
  if (!parsed.success) return `line ${line + 1} isn't a CVE ID with two scores from 0 to 1`;
  const [cve, probability, percentile] = parsed.data;
  const { rows } = state;
  if (rows.index.has(cve)) return null;
  if (rows.index.size >= limits.epssMaxRows) return `more than ${limits.epssMaxRows} rows`;
  rows.index.set(cve, rows.probability.length);
  rows.probability.push(probability);
  rows.percentile.push(percentile);
  return null;
}

// DESIGN.md §7.2: unpacked as a stream with caps, so a gzip bomb stops at the limit
export async function parseEpss(gz: Uint8Array, limits: ThreatLimits): Promise<Result<EpssData>> {
  if (gz.byteLength > limits.epssMaxGzipBytes) {
    return fail(`the file is larger than the ${limits.epssMaxGzipBytes}-byte cap`);
  }
  const gunzip = createGunzip();
  gunzip.end(gz);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const state: LineState = { line: 0, first: null, rows: new Rows() };
  let unpacked = 0;
  let rest = "";
  try {
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      unpacked += chunk.byteLength;
      if (unpacked > limits.epssMaxUnpackedBytes) {
        return fail(`unpacks to more than the ${limits.epssMaxUnpackedBytes}-byte cap`);
      }
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop() ?? "";
      if (rest.length > limits.epssMaxLineChars) return fail("a line is longer than the cap");
      for (const line of lines) {
        if (line.length > limits.epssMaxLineChars) return fail("a line is longer than the cap");
        const problem = readLine(line, state, limits);
        if (problem !== null) return fail(problem);
      }
    }
    const last = rest + decoder.decode();
    if (last !== "") {
      const problem = readLine(last, state, limits);
      if (problem !== null) return fail(problem);
    }
  } catch (err) {
    return fail(`not a valid gzip file of UTF-8 text (${errorText(err)})`);
  } finally {
    gunzip.destroy();
  }
  return finish(state);
}

function finish(state: LineState): Result<EpssData> {
  const { first, rows } = state;
  if (first === null || state.line < 2) return fail("the file has no header");
  if (rows.index.size === 0) return fail("the file has no scores");
  const { scoreDate } = first;
  return ok({
    modelVersion: first.modelVersion,
    scoreDate,
    size: rows.index.size,
    get(cve) {
      const at = rows.index.get(cve);
      if (at === undefined) return null;
      const probability = rows.probability[at];
      const percentile = rows.percentile[at];
      if (probability === undefined || percentile === undefined) return null;
      return { probability, percentile, scoreDate };
    },
  });
}
