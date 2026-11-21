import { z } from "zod";

// DESIGN.md §16.8: POST /api/uploads/:uploadId/files; unknown fields are refused
const BatchSchema = z.strictObject({
  files: z.array(z.strictObject({ path: z.string(), contentBase64: z.string() })),
});

export type BatchFile = { path: string; contentBase64: string; size: number };

export type ParsedBatch =
  | { ok: true; files: BatchFile[] }
  | { ok: false; code: "payload_too_large" | "invalid_request"; message: string };

const NOT_BASE64 = /[^A-Za-z0-9+/=]/;

// Strict RFC 4648 base64, padded; returns the decoded size, or null. No regex loops: 27 MiB inputs
export function base64Size(text: string): number | null {
  if (text.length % 4 !== 0 || NOT_BASE64.test(text)) return null;
  const firstPad = text.indexOf("=");
  const padding = firstPad === -1 ? 0 : text.length - firstPad;
  if (padding > 2 || (padding > 0 && text.slice(firstPad) !== "=".repeat(padding))) return null;
  return (text.length / 4) * 3 - padding;
}

export function decodeBase64(text: string): Uint8Array {
  return Buffer.from(text, "base64");
}

const invalid = (message: string): ParsedBatch => ({ ok: false, code: "invalid_request", message });

// The byte cap is checked before anything is parsed (DESIGN.md §6.5)
export function parseUploadBatch(body: Uint8Array | string, maxBatchBytes: number): ParsedBatch {
  const size = typeof body === "string" ? Buffer.byteLength(body, "utf8") : body.byteLength;
  if (size > maxBatchBytes) {
    return {
      ok: false,
      code: "payload_too_large",
      message: "This batch is larger than the upload limit. Send fewer files per batch.",
    };
  }
  let json: unknown;
  try {
    const text =
      typeof body === "string" ? body : new TextDecoder("utf-8", { fatal: true }).decode(body);
    json = JSON.parse(text);
  } catch {
    return invalid("The batch isn't valid JSON.");
  }
  const parsed = BatchSchema.safeParse(json);
  if (!parsed.success) return invalid("The batch must be { files: [{ path, contentBase64 }] }.");
  const files: BatchFile[] = [];
  for (const file of parsed.data.files) {
    const decoded = base64Size(file.contentBase64);
    if (decoded === null) return invalid("A file's content isn't valid base64.");
    files.push({ ...file, size: decoded });
  }
  return { ok: true, files };
}
