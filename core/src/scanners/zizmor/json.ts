import { z } from "zod";
import type { Result } from "../../findings/result.ts";

// DESIGN.md §5.7: an allowlist. Unlisted fields, such as concrete.feature, concrete.comments,
// symbolic.feature_kind and fixes, hold the workflow's own text and are dropped by zod unread.
const point = z.object({ row: z.int().min(0), column: z.int().min(0) });

const routeStep = z.union([
  z.object({ Key: z.string() }).transform(({ Key }) => ({ Key })),
  z.object({ Index: z.int().min(0) }).transform(({ Index }) => ({ Index })),
]);

const location = z.object({
  symbolic: z.object({
    key: z.object({ Local: z.object({ verbatim_path: z.string().min(1) }).optional() }),
    annotation: z.string(),
    route: z.object({ route: z.array(routeStep) }),
    kind: z.string().max(50),
  }),
  concrete: z.object({
    location: z.object({ start_point: point, end_point: point }),
  }),
});

const finding = z.object({
  ident: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  desc: z.string(),
  url: z.string(),
  determinations: z.object({
    confidence: z.enum(["Unknown", "Low", "Medium", "High"]),
    severity: z.enum(["Unknown", "Informational", "Low", "Medium", "High"]),
  }),
  locations: z.array(location).min(1),
});

const report = z.array(finding);

export type ZizmorRouteStep = { Key: string } | { Index: number };

export type ZizmorLocation = {
  path: string | null;
  annotation: string;
  route: ZizmorRouteStep[];
  kind: string;
  // 1-based (json-v1 rows are 0-based); an end at column 0 stops on the line before
  line: number;
  endLine: number;
};

export type ZizmorResult = {
  ruleId: string;
  desc: string;
  url: string;
  confidence: z.infer<typeof finding>["determinations"]["confidence"];
  severity: z.infer<typeof finding>["determinations"]["severity"];
  locations: ZizmorLocation[];
};

type Point = z.infer<typeof point>;

function lines(start: Point, end: Point): { line: number; endLine: number } {
  const last = end.column === 0 && end.row > start.row ? end.row - 1 : end.row;
  return { line: start.row + 1, endLine: Math.max(start.row, last) + 1 };
}

export function parseZizmorJson(stdout: Uint8Array): Result<ZizmorResult[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(stdout));
  } catch {
    return { ok: false, error: "zizmor's output isn't valid JSON" };
  }
  const parsed = report.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "zizmor's output isn't in the expected shape" };
  return {
    ok: true,
    value: parsed.data.map((f) => ({
      ruleId: f.ident,
      desc: f.desc,
      url: f.url,
      confidence: f.determinations.confidence,
      severity: f.determinations.severity,
      locations: f.locations.map((l) => ({
        path: l.symbolic.key.Local?.verbatim_path ?? null,
        annotation: l.symbolic.annotation,
        route: l.symbolic.route.route,
        kind: l.symbolic.kind,
        ...lines(l.concrete.location.start_point, l.concrete.location.end_point),
      })),
    })),
  };
}
