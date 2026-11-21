import type { SkippedPath } from "@patchit/core/api/scans";
import {
  createUploadResponse,
  finishUploadResponse,
  UPLOAD_LIMITS,
  type UploadLimits,
  uploadFilesResponse,
} from "@patchit/core/api/uploads";
import type { ApiResult, UploadFile, UploadInput, UploadProgress } from "../client.ts";
import { clientFailure, failed } from "../failure.ts";
import { api, type Requester } from "./request.ts";

type Batch = { path: string; contentBase64: string }[];

// Room left in each batch body for the JSON around the contents
const BATCH_HEADROOM = 64 * 1024;
const PER_FILE_JSON = 64;

const base64Bytes = (bytes: number) => Math.ceil(bytes / 3) * 4;

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

// Files in send order, cut so each batch's JSON stays under the server's batch cap
export function planBatches(files: UploadFile[], limits: UploadLimits): UploadFile[][] {
  const room = limits.maxBatchBytes - BATCH_HEADROOM;
  const batches: UploadFile[][] = [];
  let current: UploadFile[] = [];
  let size = 0;
  for (const file of files) {
    const cost = base64Bytes(file.bytes) + file.path.length * 6 + PER_FILE_JSON;
    if (current.length > 0 && size + cost > room) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(file);
    size += cost;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

async function encode(batch: UploadFile[]): Promise<Batch | null> {
  const out: Batch = [];
  for (const file of batch) {
    try {
      out.push({ path: file.path, contentBase64: toBase64(await file.read()) });
    } catch {
      return null;
    }
  }
  return out;
}

// DESIGN.md §6.2 and §16.8: over-cap files are skipped here and shown; the rest go in batches
export async function uploadFolder(
  requester: Requester,
  input: UploadInput,
  onProgress: (progress: UploadProgress) => void,
): Promise<ApiResult<{ repoId: string; scanId: string }>> {
  const skipped: SkippedPath[] = [];
  const files: UploadFile[] = [];
  for (const file of input.files) {
    if (file.bytes <= UPLOAD_LIMITS.maxFileBytes) files.push(file);
    else skipped.push({ path: file.path, reason: "too_large" });
  }
  if (input.signal?.aborted) return failed(clientFailure("cancelled"));
  if (files.length === 0) {
    return failed(clientFailure("file_unreadable", 0, "The folder has no files patchit can send."));
  }

  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const created = await requester.json("POST", api`/api/uploads`, createUploadResponse, {
    label: input.label,
    fileCount: files.length,
    totalBytes,
    ...(input.repoId ? { repoId: input.repoId } : {}),
  });
  if (!created.ok) return created;
  const { uploadId, limits } = created.data;
  const cancel = () => requester.done("DELETE", api`/api/uploads/${uploadId}`);
  // Cancelling is checked between batches, and the server's copy is removed at once
  const stopped = async () => {
    await cancel();
    return failed<{ repoId: string; scanId: string }>(clientFailure("cancelled"));
  };

  let sentFiles = 0;
  let sentBytes = 0;
  onProgress({ sentFiles, sentBytes, skipped: [...skipped] });
  for (const batch of planBatches(files, limits)) {
    if (input.signal?.aborted) return stopped();
    const encoded = await encode(batch);
    if (!encoded) {
      await cancel();
      return failed(clientFailure("file_unreadable"));
    }
    const path = api`/api/uploads/${uploadId}/files`;
    const sent = await requester.json("POST", path, uploadFilesResponse, { files: encoded });
    if (!sent.ok) {
      await cancel();
      return sent;
    }
    skipped.push(...sent.data.skipped);
    sentFiles += batch.length;
    sentBytes += batch.reduce((sum, f) => sum + f.bytes, 0);
    onProgress({ sentFiles, sentBytes, skipped: [...skipped] });
  }

  if (input.signal?.aborted) return stopped();
  const finish = api`/api/uploads/${uploadId}/finish`;
  const finished = await requester.json("POST", finish, finishUploadResponse, { history: false });
  if (!finished.ok) await cancel();
  return finished;
}
