import {
  createUploadStaging,
  type UploadBatchResult,
  type UploadError,
  type UploadStaging,
} from "@patchit/core/source/upload";

// DESIGN.md §6.2, §6.7 (default): open uploads hold temp folders, so only a few are kept
export const MAX_OPEN_UPLOADS = 4;
const SWEEP_MS = 60_000;

export type OpenUpload = {
  readonly id: string;
  readonly label: string;
  readonly repoId: string | null;
  readonly staging: UploadStaging;
};

export type UploadCreate =
  | { readonly ok: true; readonly upload: OpenUpload }
  | { readonly ok: false; readonly error: UploadError };

export type Uploads = {
  create(input: {
    label: string;
    fileCount: number;
    totalBytes: number;
    repoId: string | null;
  }): Promise<UploadCreate>;
  addBatch(id: string, body: string): Promise<UploadBatchResult | null>;
  // Hands the upload to its scan, which removes its folder when the scan ends
  take(id: string): OpenUpload | null;
  cancel(id: string): Promise<boolean>;
  close(): Promise<void>;
};

export type UploadOptions = {
  readonly tmpRoot: string;
  readonly now: () => number;
  readonly newId: () => string;
};

export function createUploads(options: UploadOptions): Uploads {
  const open = new Map<string, OpenUpload>();

  const drop = async (id: string): Promise<boolean> => {
    const upload = open.get(id);
    if (upload === undefined) return false;
    open.delete(id);
    await upload.staging.cancel();
    return true;
  };

  // DESIGN.md §6.5: an upload idle for 30 minutes is cancelled and its folder removed
  const sweep = async (): Promise<void> => {
    const now = options.now();
    for (const [id, upload] of [...open]) {
      if (upload.staging.expiresAt().getTime() <= now) await drop(id);
    }
  };
  const timer = setInterval(() => void sweep(), SWEEP_MS);
  timer.unref();

  return {
    async create(input) {
      await sweep();
      const made = await createUploadStaging({
        tmpRoot: options.tmpRoot,
        fileCount: input.fileCount,
        totalBytes: input.totalBytes,
        now: options.now,
      });
      if (!made.ok) return made;
      const upload: OpenUpload = {
        id: options.newId(),
        label: input.label,
        repoId: input.repoId,
        staging: made.staging,
      };
      open.set(upload.id, upload);
      for (const id of [...open.keys()].slice(0, Math.max(0, open.size - MAX_OPEN_UPLOADS))) {
        await drop(id);
      }
      return { ok: true, upload };
    },
    async addBatch(id, body) {
      await sweep();
      const upload = open.get(id);
      if (upload === undefined) return null;
      const added = await upload.staging.addBatch(body);
      if (!added.ok && added.error.cancelled) open.delete(id);
      return added;
    },
    take(id) {
      const upload = open.get(id) ?? null;
      open.delete(id);
      return upload;
    },
    cancel: drop,
    async close() {
      clearInterval(timer);
      for (const id of [...open.keys()]) await drop(id);
    },
  };
}
