import type { ExportFormat } from "./input.ts";

const SLUG_MAX = 60;
const COMBINING_MARKS = /\p{M}+/gu;

// DESIGN.md §15: the label in ASCII letters, digits and hyphens
export function slugOf(label: string): string {
  const slug = label
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .toLowerCase()
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "repo" : slug;
}

const EXTENSIONS: Record<ExportFormat, string> = { json: "json", sarif: "sarif" };

export const CONTENT_TYPES: Record<ExportFormat, string> = {
  json: "application/json; charset=utf-8",
  sarif: "application/sarif+json; charset=utf-8",
};

export function exportFilename(label: string, at: Date, format: ExportFormat): string {
  return `patchit-${slugOf(label)}-${at.toISOString().slice(0, 10)}.${EXTENSIONS[format]}`;
}

// The name is plain ASCII with no quotes or backslashes, so it goes in the header as is
export function contentDisposition(filename: string): string {
  return `attachment; filename="${filename}"`;
}
