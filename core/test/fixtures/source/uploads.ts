import assert from "node:assert/strict";
import { UPLOAD_LIMITS, type UploadLimits } from "../../../src/source/caps.ts";
import {
  createUploadStaging,
  type UploadBatchResult,
  type UploadStaging,
} from "../../../src/source/upload.ts";

export const EMPTY_SANDBOX = ["a", "a/b", "a/b/tmp"];

export const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

export const batch = (files: [string, string][]) =>
  JSON.stringify({ files: files.map(([p, text]) => ({ path: p, contentBase64: b64(text) })) });

export async function stagedIn(
  tmpRoot: string,
  limits?: Partial<UploadLimits>,
  now?: () => number,
): Promise<UploadStaging> {
  const limitsUsed = { ...UPLOAD_LIMITS, ...limits };
  const created = await createUploadStaging({
    tmpRoot,
    fileCount: 1,
    totalBytes: 1,
    limits: limitsUsed,
    now,
  });
  assert.ok(created.ok);
  return created.staging;
}

export function accepted(result: UploadBatchResult) {
  assert.ok(result.ok, `expected success, got ${JSON.stringify(result)}`);
  return result;
}

export async function finished(staging: UploadStaging) {
  const done = await staging.finish();
  assert.ok(done.ok);
  return done.root;
}

export const codeOf = (result: { ok: boolean; error?: { code: string; cap?: string } }) =>
  result.ok ? "ok" : [result.error?.code, result.error?.cap].filter(Boolean).join(":");
