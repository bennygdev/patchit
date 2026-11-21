import { attribute, cleanText, escapeFences } from "./clean.ts";
import { type AdvisoryText, own, type PromptFinding } from "./inputs.ts";
import { code } from "./values.ts";

// DESIGN.md §9.2 (defaults)
export const ADVISORIES_IN_FULL = 10;
export const ADVISORY_MAX_CHARS = 4000;
export const CUT_MARK = "…[cut]";

export type AdvisoryDetail = "full" | "summary" | "none";

export type AdvisoryPart = {
  blocks: string[];
  more: string | null;
  cut: string[];
  hasDetails: boolean;
};

export function clipChars(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max
    ? text
    : `${chars.slice(0, max - CUT_MARK.length).join("")}${CUT_MARK}`;
}

export function osvLink(id: string): string {
  return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
}

// The unit's advisory records, in finding order, each once
export function advisoriesOf(
  findings: readonly PromptFinding[],
  records: Readonly<Record<string, AdvisoryText>>,
): AdvisoryText[] {
  const seen = new Set<string>();
  const out: AdvisoryText[] = [];
  for (const { finding } of findings) {
    for (const id of finding.ids) {
      const record = own(records, id);
      if (record === undefined || seen.has(id)) continue;
      seen.add(id);
      out.push(record);
    }
  }
  return out;
}

function body(a: AdvisoryText, detail: AdvisoryDetail): { text: string; cut: boolean } {
  const parts = detail === "full" ? [a.summary, a.details] : [a.summary];
  const cleaned = cleanText(parts.filter((p) => p.trim() !== "").join("\n\n")).trim();
  const clipped = clipChars(cleaned, ADVISORY_MAX_CHARS);
  const text = clipped === "" ? "(No summary.)" : escapeFences(clipped);
  return { text, cut: clipped !== cleaned };
}

// DESIGN.md §9.2: at most 10 in full; the rest by ID, with their osv.dev links
export function advisoryPart(
  advisories: readonly AdvisoryText[],
  detail: AdvisoryDetail,
): AdvisoryPart {
  const hasDetails = advisories.some((a) => a.details.trim() !== "");
  const shown = detail === "none" ? [] : advisories.slice(0, ADVISORIES_IN_FULL);
  const rest = advisories.slice(shown.length);
  const cut: string[] = [];
  const blocks = shown.map((a) => {
    const { text, cut: clipped } = body(a, detail);
    if (clipped && !cut.includes("advisory text past 4,000 characters")) {
      cut.push("advisory text past 4,000 characters");
    }
    return `<untrusted-advisory id="${attribute(a.id)}" source="${attribute(osvLink(a.id))}">\n${text}\n</untrusted-advisory>`;
  });
  const links = rest.flatMap((a) => {
    const id = code("id", a.id, "");
    return id === "" ? [] : [`${id} (${osvLink(a.id)})`];
  });
  const unprintable = rest.length - links.length;
  const tail =
    unprintable > 0
      ? `${links.length > 0 ? ", and " : ""}${unprintable} with IDs patchit won't print`
      : "";
  const more =
    rest.length === 0 ? null : `More advisories on this package: ${links.join(", ")}${tail}.`;
  if (detail === "full" && rest.length > 0)
    cut.push(`advisory text past the first ${ADVISORIES_IN_FULL}`);
  return { blocks, more, cut, hasDetails };
}
