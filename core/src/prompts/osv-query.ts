import { z } from "zod";
import { type OsvTargetAdvisory, osvTargetAdvisory } from "./ranges.ts";

// DESIGN.md §9.5 and §17.2: POST https://api.osv.dev/v1/query through the `osv-query` purpose
export const OSV_QUERY_URL = "https://api.osv.dev/v1/query";
const MAX_PAGES = 3;

const id = z.string().min(1).max(100);
const queryResponse = z.object({
  vulns: z
    .array(
      z.object({
        id,
        aliases: z.array(z.string().max(100)).max(1000).optional(),
        // Read on its own below, so a record whose ranges don't parse can't fail the lookup
        affected: z.unknown().optional(),
      }),
    )
    .max(10_000)
    .optional(),
  next_page_token: z.string().min(1).max(4096).optional(),
});
type Vuln = NonNullable<z.infer<typeof queryResponse>["vulns"]>[number];

export type OsvVerdict =
  | { kind: "clean"; ids: string[]; records: OsvTargetAdvisory[] }
  | { kind: "malicious" }
  | { kind: "failed" }
  | { kind: "cancelled" };

type Query = { ecosystem: string; name: string; version: string };

async function page(
  fetch: typeof globalThis.fetch,
  q: Query,
  token: string | null,
  signal: AbortSignal | undefined,
): Promise<z.infer<typeof queryResponse> | null> {
  const body = {
    package: { ecosystem: q.ecosystem, name: q.name },
    version: q.version,
    ...(token === null ? {} : { page_token: token }),
  };
  const response = await fetch(OSV_QUERY_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(body),
    signal: signal ?? null,
  });
  if (response.status !== 200) return null;
  const parsed = queryResponse.safeParse(JSON.parse(await response.text()));
  return parsed.success ? parsed.data : null;
}

const isMalicious = (v: { id: string; aliases?: string[] | undefined }): boolean =>
  [v.id, ...(v.aliases ?? [])].some((x) => x.startsWith("MAL-"));

function recordOf(v: Vuln): OsvTargetAdvisory[] {
  const parsed = osvTargetAdvisory.safeParse({ id: v.id, affected: v.affected });
  return parsed.success ? [parsed.data] : [];
}

// Every advisory OSV lists for one version, with its ranges, and whether any is a MAL- record
export async function queryVersion(
  fetch: typeof globalThis.fetch,
  q: Query,
  signal?: AbortSignal,
): Promise<OsvVerdict> {
  const ids: string[] = [];
  const records: OsvTargetAdvisory[] = [];
  let token: string | null = null;
  try {
    for (let n = 0; n < MAX_PAGES; n++) {
      const data = await page(fetch, q, token, signal);
      if (data === null) return { kind: "failed" };
      const vulns = data.vulns ?? [];
      if (vulns.some(isMalicious)) return { kind: "malicious" };
      ids.push(...vulns.map((v) => v.id));
      records.push(...vulns.flatMap(recordOf));
      token = data.next_page_token ?? null;
      if (token === null) return { kind: "clean", ids, records };
    }
    return { kind: "failed" };
  } catch {
    return signal?.aborted === true ? { kind: "cancelled" } : { kind: "failed" };
  }
}
