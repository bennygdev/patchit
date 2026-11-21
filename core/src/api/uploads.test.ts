import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createUploadRequest,
  finishUploadRequest,
  UPLOAD_LIMITS,
  uploadFilesRequest,
  uploadFilesResponse,
} from "./uploads.ts";

test("an upload is created within the caps", () => {
  const body = { label: "design-tokens", fileCount: 412, totalBytes: 3_100_000 };
  assert.equal(createUploadRequest.safeParse(body).success, true);
  assert.equal(createUploadRequest.safeParse({ ...body, extra: 1 }).success, false);
  const tooMany = { ...body, fileCount: UPLOAD_LIMITS.maxFiles + 1 };
  assert.equal(createUploadRequest.safeParse(tooMany).success, false);
});

test("files are sent as base64", () => {
  const files = [{ path: "package.json", contentBase64: "e30K" }];
  assert.equal(uploadFilesRequest.safeParse({ files }).success, true);
  const notBase64 = [{ path: "package.json", contentBase64: "{}" }];
  assert.equal(uploadFilesRequest.safeParse({ files: notBase64 }).success, false);
});

test("skipped files carry a known reason", () => {
  const body = {
    accepted: 1,
    skipped: [{ path: "node_modules", reason: "default_skip" }],
    totals: { files: 1, bytes: 3 },
  };
  assert.equal(uploadFilesResponse.safeParse(body).success, true);
  const unknown = { ...body, skipped: [{ path: "x", reason: "boring" }] };
  assert.equal(uploadFilesResponse.safeParse(unknown).success, false);
});

test("uploads never scan history", () => {
  assert.equal(finishUploadRequest.safeParse({ history: false }).success, true);
  assert.equal(finishUploadRequest.safeParse({ history: true }).success, false);
});
