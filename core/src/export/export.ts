import type { Result } from "../findings/result.ts";
import { CONTENT_TYPES, contentDisposition, exportFilename } from "./filename.ts";
import type { ExportFile, ExportFormat, ExportInput } from "./input.ts";
import { buildJsonExport } from "./json.ts";
import { buildSarifExport, GITHUB_LIMITS, type SarifLimits } from "./sarif.ts";

// DESIGN.md §15: the file GET /api/repos/:repoId/export sends
export function exportFindings(
  input: ExportInput,
  format: ExportFormat,
  limits: SarifLimits = GITHUB_LIMITS,
): Result<ExportFile> {
  const filename = exportFilename(input.repo.label, input.generatedAt, format);
  const file = {
    filename,
    contentType: CONTENT_TYPES[format],
    contentDisposition: contentDisposition(filename),
  };
  if (format === "json") {
    const json = buildJsonExport(input);
    if (!json.ok) return json;
    return {
      ok: true,
      value: { ...file, body: `${JSON.stringify(json.value, null, 2)}\n`, notes: [] },
    };
  }
  const sarif = buildSarifExport(input, limits);
  if (!sarif.ok) return sarif;
  return { ok: true, value: { ...file, body: sarif.value.body, notes: sarif.value.notes } };
}
