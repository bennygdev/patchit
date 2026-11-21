import {
  type CreateUploadResponse,
  createUploadRequest,
  type FinishUploadResponse,
  finishUploadRequest,
  type UploadFilesResponse,
  uploadFilesRequest,
} from "@patchit/core/api/uploads";
import { z } from "zod";
import { apiError } from "../http/errors.ts";
import { type ApiRoute, noParams, noQuery, readRoute, writeRoute } from "../http/routes.ts";
import type { Services } from "../services/services.ts";
import { NOT_FOUND, notFound, uploadError } from "./fail.ts";

const uploadParams = z.strictObject({ uploadId: z.uuid() });
const FOLDER_NAME_MAX = 255;
const NOT_UPLOAD = "Only an uploaded repository can take a new upload of its folder.";

// DESIGN.md §16.8
export function uploadRoutes(s: Services): ApiRoute[] {
  return [
    writeRoute({
      method: "POST",
      path: "/api/uploads",
      params: noParams,
      query: noQuery,
      body: createUploadRequest,
      handle: async ({ body }) => {
        if (body.repoId !== undefined) {
          const repo = await s.store.repos.get(body.repoId);
          if (repo.kind !== "ok") return notFound(NOT_FOUND.repo);
          if (repo.value.kind !== "upload") return apiError("invalid_state", NOT_UPLOAD);
        }
        const made = await s.uploads.create({
          label: body.label,
          fileCount: body.fileCount,
          totalBytes: body.totalBytes,
          repoId: body.repoId ?? null,
        });
        if (!made.ok) return uploadError(made.error);
        const { upload } = made;
        const answer: CreateUploadResponse = {
          uploadId: upload.id,
          expiresAt: upload.staging.expiresAt().toISOString(),
          limits: upload.staging.limits,
        };
        return Response.json(answer, { status: 201 });
      },
    }),
    // The batch was parsed and checked here already; staging parses it again with its own caps
    writeRoute({
      method: "POST",
      path: "/api/uploads/:uploadId/files",
      params: uploadParams,
      query: noQuery,
      body: uploadFilesRequest,
      limit: "upload",
      handle: async ({ c, params, body }) => {
        const added = await s.uploads.addBatch(params.uploadId, JSON.stringify(body));
        if (added === null) return notFound(NOT_FOUND.upload);
        if (!added.ok) return uploadError(added.error);
        const answer: UploadFilesResponse = {
          accepted: added.accepted,
          skipped: added.skipped,
          totals: added.totals,
        };
        return c.json(answer);
      },
    }),
    writeRoute({
      method: "POST",
      path: "/api/uploads/:uploadId/finish",
      params: uploadParams,
      query: noQuery,
      body: finishUploadRequest,
      handle: async ({ params }) => {
        const upload = s.uploads.take(params.uploadId);
        if (upload === null) return notFound(NOT_FOUND.upload);
        const handle = { finish: upload.staging.finish, cancel: upload.staging.cancel };
        let repoId = upload.repoId;
        if (repoId === null) {
          repoId = s.newId();
          const written = await s.store.repos.put({
            schema: 1,
            id: repoId,
            kind: "upload",
            label: upload.label,
            createdAt: new Date(s.now()).toISOString(),
            // DESIGN.md §14: an uploaded folder can't be fetched again, so it's never re-scanned
            dailyRescan: false,
            upload: { folderName: upload.label.slice(0, FOLDER_NAME_MAX) },
          });
          if (!written.ok) {
            await handle.cancel();
            return apiError("internal_error", "The uploaded folder couldn't be saved.");
          }
        }
        const queued = await s.scans.enqueueUpload(repoId, upload.label, handle);
        if (!queued.ok) return apiError(queued.reason, queued.message);
        const answer: FinishUploadResponse = { repoId, scanId: queued.scanId };
        return Response.json(answer, { status: 202 });
      },
    }),
    readRoute({
      method: "DELETE",
      path: "/api/uploads/:uploadId",
      params: uploadParams,
      query: noQuery,
      handle: async ({ c, params }) => {
        if (!(await s.uploads.cancel(params.uploadId))) return notFound(NOT_FOUND.upload);
        return c.body(null, 204);
      },
    }),
  ];
}
