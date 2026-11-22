import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { repoResponse } from "@patchit/core/api/repos";
import { scanResponse } from "@patchit/core/api/scans";
import { createUploadResponse, uploadFilesResponse } from "@patchit/core/api/uploads";
import { type Api, json, openApi, tmpLeft } from "../../test/fixtures/api/harness.ts";
import { errorCode } from "../http/test-app.ts";

let api: Api;
afterEach(async () => {
  await api?.close();
});

const b64 = (text: string) => Buffer.from(text).toString("base64");

async function create(body: Record<string, unknown> = {}): Promise<string> {
  const res = await api.call("POST", "/api/uploads", {
    label: "my folder",
    fileCount: 2,
    totalBytes: 10,
    ...body,
  });
  assert.equal(res.status, 201);
  return createUploadResponse.parse(await res.json()).uploadId;
}

describe("uploads", () => {
  test("create, send a batch, finish: a new upload repository is scanned and cleaned up", async () => {
    api = await openApi();
    const created = await api.call("POST", "/api/uploads", {
      label: "my folder",
      fileCount: 2,
      totalBytes: 10,
    });
    const answer = createUploadResponse.parse(await created.json());
    assert.deepEqual(answer.limits, {
      maxFiles: 200_000,
      maxTotalBytes: 2 * 1024 ** 3,
      maxFileBytes: 20 * 1024 ** 2,
      maxBatchBytes: 32 * 1024 ** 2,
      maxDepth: 64,
      maxPathBytes: 1024,
    });
    const files = [
      { path: "src/app.js", contentBase64: b64("let a = 1;\n") },
      { path: "node_modules/x/index.js", contentBase64: b64("x") },
    ];
    const batch = await api.call("POST", `/api/uploads/${answer.uploadId}/files`, { files });
    const sent = uploadFilesResponse.parse(await batch.json());
    assert.equal(sent.accepted, 1);
    assert.deepEqual(sent.skipped, [{ path: "node_modules/x/index.js", reason: "default_skip" }]);
    const finished = await api.call("POST", `/api/uploads/${answer.uploadId}/finish`, {
      history: false,
    });
    assert.equal(finished.status, 202);
    const { repoId, scanId } = await json<{ repoId: string; scanId: string }>(finished);
    await api.s.scans.idle();
    const { repo } = repoResponse.parse(
      await (await api.call("GET", `/api/repos/${repoId}`)).json(),
    );
    assert.deepEqual([repo.kind, repo.label, repo.dailyRescan], ["upload", "my folder", false]);
    const scan = scanResponse.parse(await (await api.call("GET", `/api/scans/${scanId}`)).json());
    assert.equal(scan.scan.status, "done");
    assert.deepEqual(await tmpLeft(api), []);
    const again = await api.call("POST", `/api/repos/${repoId}/scans`, {
      history: false,
      trigger: "user",
    });
    assert.equal(await errorCode(again), "reupload_required");
    const finishedTwice = await api.call("POST", `/api/uploads/${answer.uploadId}/finish`, {
      history: false,
    });
    assert.equal(await errorCode(finishedTwice), "not_found");
  });

  test("a refused path cancels the upload; bad JSON or base64 is refused and changes nothing", async () => {
    api = await openApi();
    const id = await create();
    const bad = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "a.txt", contentBase64: "not base64!" }],
    });
    assert.equal(await errorCode(bad), "invalid_request");
    const raw = await api.app.call(`/api/uploads/${id}/files`, {
      method: "POST",
      headers: { cookie: api.cookie, "content-type": "application/json" },
      body: "{files:",
    });
    assert.equal(await errorCode(raw), "invalid_request");
    const ok = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "a.txt", contentBase64: b64("a") }],
    });
    assert.equal(ok.status, 200);
    const outside = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "../outside.txt", contentBase64: b64("a") }],
    });
    assert.equal(outside.status, 400);
    assert.equal(await errorCode(outside), "invalid_path");
    const after = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "b.txt", contentBase64: b64("b") }],
    });
    assert.equal(await errorCode(after), "not_found");
    assert.deepEqual(await tmpLeft(api), []);
  });

  // The browser skips these names first, so only a client that isn't patchit's page sends one
  test("a name the page would skip still cancels the whole upload, with nothing written", async () => {
    api = await openApi();
    for (const bad of ["a\\b.txt", `bell${String.fromCodePoint(0x7)}.txt`, "C:evil.txt"]) {
      const id = await create();
      const res = await api.call("POST", `/api/uploads/${id}/files`, {
        files: [
          { path: "fine.txt", contentBase64: b64("a") },
          { path: bad, contentBase64: b64("b") },
        ],
      });
      assert.equal(await errorCode(res), "invalid_path");
      const finish = await api.call("POST", `/api/uploads/${id}/finish`, { history: false });
      assert.equal(await errorCode(finish), "not_found");
      assert.deepEqual(await tmpLeft(api), []);
    }
  });

  test("over-large counts are refused; delete cancels; a repoId must be an upload", async () => {
    api = await openApi();
    const tooMany = await api.call("POST", "/api/uploads", {
      label: "x",
      fileCount: 200_001,
      totalBytes: 1,
    });
    assert.equal(await errorCode(tooMany), "invalid_request");
    const id = await create({ fileCount: 1 });
    assert.equal((await api.call("DELETE", `/api/uploads/${id}`)).status, 204);
    assert.equal(await errorCode(await api.call("DELETE", `/api/uploads/${id}`)), "not_found");
    const local = await api.call("POST", "/api/repos", { kind: "local", path: api.project });
    const { repo } = repoResponse.parse(await local.json());
    const wrong = await api.call("POST", "/api/uploads", {
      label: "x",
      fileCount: 1,
      totalBytes: 1,
      repoId: repo.id,
    });
    assert.equal(await errorCode(wrong), "invalid_state");
    assert.deepEqual(await tmpLeft(api), []);
  });

  test("a batch body over 32 MiB is refused at the HTTP layer and the upload goes on", async () => {
    api = await openApi();
    const id = await create();
    const huge = "A".repeat(33 * 1024 * 1024);
    const res = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "big.bin", contentBase64: huge }],
    });
    assert.equal(res.status, 413);
    assert.equal(await errorCode(res), "payload_too_large");
    const ok = await api.call("POST", `/api/uploads/${id}/files`, {
      files: [{ path: "a.txt", contentBase64: b64("a") }],
    });
    assert.equal(ok.status, 200);
  });
});
