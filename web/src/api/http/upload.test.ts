import assert from "node:assert/strict";
import { test } from "node:test";
import { UPLOAD_LIMITS } from "@patchit/core/api/uploads";
import type { UploadFile, UploadProgress } from "../client.ts";
import { createRequester } from "./request.ts";
import { planBatches, toBase64, uploadFolder } from "./upload.ts";

const uploadId = "8a1f3c2e-4b5d-4e6f-8a7b-9c0d1e2f3a4b";
const repoId = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
const scanId = "2c3d4e5f-6071-4829-93a4-b5c6d7e8f9a0";
const limits = { ...UPLOAD_LIMITS, maxBatchBytes: 200 * 1024 };

const file = (path: string, bytes: number): UploadFile => ({
  path,
  bytes,
  read: async () => new Uint8Array(bytes).fill(65),
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

type Sent = { method: string; url: string; body: unknown };

function server(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const requester = createRequester({
    fetch: async (input, init = {}) => {
      const call = {
        method: init.method ?? "GET",
        url: String(input),
        body: typeof init.body === "string" ? JSON.parse(init.body) : null,
      };
      sent.push(call);
      return answer(call);
    },
    report: () => {},
    reportBug: () => assert.fail("no bugs expected"),
  });
  return { requester, sent };
}

function happy(sent: Sent): Response {
  if (sent.url === "/api/uploads") {
    return json(201, { uploadId, expiresAt: "2026-11-21T09:00:00Z", limits });
  }
  if (sent.url.endsWith("/files")) {
    const files = (sent.body as { files: unknown[] }).files;
    return json(200, { accepted: files.length, skipped: [], totals: { files: 0, bytes: 0 } });
  }
  if (sent.url.endsWith("/finish")) return json(202, { repoId, scanId });
  return new Response(null, { status: 204 });
}

test("base64 matches Node's, across chunk edges", () => {
  const bytes = new Uint8Array(0x8000 * 2 + 7).map((_, i) => i % 251);
  assert.equal(toBase64(bytes), Buffer.from(bytes).toString("base64"));
});

test("batches stay under the server's batch cap, in the order picked", () => {
  const files = Array.from({ length: 10 }, (_, i) => file(`f${i}`, 40 * 1024));
  const batches = planBatches(files, limits);
  assert.ok(batches.length > 1);
  assert.deepEqual(batches.flat(), files);
  for (const batch of batches) {
    const body = JSON.stringify({
      files: batch.map((f) => ({ path: f.path, contentBase64: "A".repeat((f.bytes / 3 + 1) * 4) })),
    });
    assert.ok(body.length <= limits.maxBatchBytes, `${body.length}`);
  }
});

test("a folder goes up as create, batches and finish, with over-cap files skipped", async () => {
  const { requester, sent } = server(happy);
  const progress: UploadProgress[] = [];
  const big = {
    path: "huge.bin",
    bytes: UPLOAD_LIMITS.maxFileBytes + 1,
    read: () => assert.fail(),
  };
  const files = [...Array.from({ length: 8 }, (_, i) => file(`src/${i}.ts`, 40 * 1024)), big];
  const result = await uploadFolder(requester, { label: "site", files }, (p) => progress.push(p));
  assert.deepEqual(result, { ok: true, data: { repoId, scanId } });
  assert.deepEqual(sent[0]?.body, { label: "site", fileCount: 8, totalBytes: 8 * 40 * 1024 });
  assert.deepEqual(sent.at(-1), {
    method: "POST",
    url: `/api/uploads/${uploadId}/finish`,
    body: { history: false },
  });
  assert.equal(progress.at(-1)?.sentFiles, 8);
  assert.deepEqual(progress.at(-1)?.skipped, [{ path: "huge.bin", reason: "too_large" }]);
});

test("a refused batch cancels the upload and returns the server's failure", async () => {
  const error = { code: "invalid_path", message: "That path isn't allowed.", details: [] };
  const { requester, sent } = server((s) =>
    s.url.endsWith("/files") ? json(400, { error }) : happy(s),
  );
  const result = await uploadFolder(requester, { label: "site", files: [file("a", 3)] }, () => {});
  assert.deepEqual(result, { ok: false, failure: { status: 400, error } });
  assert.deepEqual(sent.at(-1), { method: "DELETE", url: `/api/uploads/${uploadId}`, body: null });
});

test("a file that can't be read cancels the upload", async () => {
  const { requester, sent } = server(happy);
  const broken = { path: "gone.txt", bytes: 3, read: () => Promise.reject(new Error("gone")) };
  const result = await uploadFolder(requester, { label: "site", files: [broken] }, () => {});
  assert.equal(!result.ok && result.failure.error.code, "file_unreadable");
  assert.equal(sent.at(-1)?.method, "DELETE");
});

test("cancelling between batches stops sending and removes the upload", async () => {
  const controller = new AbortController();
  const { requester, sent } = server(happy);
  const files = Array.from({ length: 10 }, (_, i) => file(`f${i}`, 40 * 1024));
  const result = await uploadFolder(
    requester,
    { label: "site", files, signal: controller.signal },
    (p) => {
      if (p.sentFiles > 0) controller.abort();
    },
  );
  assert.equal(!result.ok && result.failure.error.code, "cancelled");
  assert.equal(sent.filter((s) => s.url.endsWith("/files")).length, 1);
  assert.ok(!sent.some((s) => s.url.endsWith("/finish")));
  assert.deepEqual(sent.at(-1), { method: "DELETE", url: `/api/uploads/${uploadId}`, body: null });
});
