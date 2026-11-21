import { UPLOAD_LIMITS } from "@patchit/core/api/uploads";
import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UploadFile, UploadProgress } from "@/api/client";
import { useUploadFolder } from "@/api/mutations-sources";
import { ErrorText, Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { bytes, plural } from "@/lib/format";
import { go } from "@/lib/use-route";
import { type FolderPlan, planFolder } from "@/screens/sources/folder-pick";
import { PathList, refusalText, SkippedFolders, skipText } from "@/screens/sources/skipped-list";

type Plan = FolderPlan<File>;
type Stage =
  | { kind: "idle" }
  | { kind: "review"; plan: Plan }
  | { kind: "sending"; plan: Plan; progress: UploadProgress }
  | { kind: "cancelled" };

// Why a picked folder can't be sent at all; nothing has been read or sent by then
function blocker(plan: Plan): string | null {
  if (plan.refusedCount > 0) {
    return `${plural(plan.refusedCount, "file has", "files have")} a name patchit can't accept, so the folder can't be sent. Rename ${plan.refusedCount === 1 ? "it" : "them"}, or move ${plan.refusedCount === 1 ? "it" : "them"} out of the folder, then pick it again.`;
  }
  if (plan.overCap === "files") {
    return `This folder has more than ${UPLOAD_LIMITS.maxFiles.toLocaleString("en-GB")} files after skipping, which is more than an upload can take.`;
  }
  if (plan.overCap === "bytes") {
    return `This folder is over ${bytes(UPLOAD_LIMITS.maxTotalBytes)} after skipping, which is more than an upload can take.`;
  }
  if (plan.files.length === 0) return "There's nothing left to scan in this folder after skipping.";
  return null;
}

// Contents are read only here, when the file's batch is sent (DESIGN.md §6.2)
const toUploadFile = (f: Plan["files"][number]): UploadFile => ({
  path: f.path,
  bytes: f.bytes,
  read: async () => new Uint8Array(await f.source.arrayBuffer()),
});

function Skipped({ plan, extra }: { plan: Plan; extra: UploadProgress["skipped"] }) {
  const lines = [
    ...plan.skipped.map((s) => ({ path: s.path, text: skipText[s.reason] })),
    ...extra.map((s) => ({ path: s.path, text: skipText[s.reason] })),
  ];
  return (
    <div className="flex flex-col gap-1">
      <SkippedFolders folders={plan.skippedFolders} />
      {lines.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            Also skipped: {plural(plan.skippedCount + extra.length, "file")}
          </p>
          <PathList lines={lines} total={plan.skippedCount + extra.length} />
        </>
      )}
    </div>
  );
}

function Progress({ plan, progress }: { plan: Plan; progress: UploadProgress }) {
  const total = plan.totalBytes || plan.files.length;
  const done = plan.totalBytes ? progress.sentBytes : progress.sentFiles;
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <p className="text-sm">
        Sending {plan.label}: {progress.sentFiles} of {plural(plan.files.length, "file")},{" "}
        {bytes(progress.sentBytes)} of {bytes(plan.totalBytes)}
      </p>
      <progress
        value={done}
        max={total}
        aria-label="Upload progress"
        className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
    </div>
  );
}

// Screen 1: pick a folder; the skip list and the path rules run before any file is read
export function FolderUpload() {
  const input = useRef<HTMLInputElement | null>(null);
  const controller = useRef<AbortController | null>(null);
  const upload = useUploadFolder();
  const [stage, setStage] = useState<Stage>({ kind: "idle" });

  useEffect(() => () => controller.current?.abort(), []);

  const picked = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    upload.reset();
    const entries = Array.from(list, (file) => ({
      relativePath: file.webkitRelativePath || file.name,
      size: file.size,
      source: file,
    }));
    setStage({ kind: "review", plan: planFolder(entries, UPLOAD_LIMITS) });
  };

  const send = (plan: Plan) => {
    const abort = new AbortController();
    controller.current = abort;
    setStage({ kind: "sending", plan, progress: { sentFiles: 0, sentBytes: 0, skipped: [] } });
    upload.mutate(
      {
        input: { label: plan.label, files: plan.files.map(toUploadFile), signal: abort.signal },
        onProgress: (progress) => setStage({ kind: "sending", plan, progress }),
      },
      {
        onSuccess: ({ scanId }) => go({ name: "scan", scanId }),
        onError: (error) =>
          setStage(
            error.failure.error.code === "cancelled"
              ? { kind: "cancelled" }
              : { kind: "review", plan },
          ),
      },
    );
  };

  const choose = (
    <>
      <input
        ref={(el) => {
          input.current = el;
          if (el) el.webkitdirectory = true;
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          picked(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      <Button
        variant={stage.kind === "review" ? "outline" : "default"}
        onClick={() => input.current?.click()}
        className="self-start"
      >
        <Upload />
        {stage.kind === "review" ? "Pick another folder" : "Choose a folder"}
      </Button>
    </>
  );

  if (stage.kind === "sending") {
    return (
      <div className="flex flex-col gap-3">
        <Progress plan={stage.plan} progress={stage.progress} />
        <Skipped plan={stage.plan} extra={stage.progress.skipped} />
        <Button
          variant="outline"
          className="self-start"
          onClick={() => controller.current?.abort()}
        >
          Cancel
        </Button>
      </div>
    );
  }

  if (stage.kind === "review") {
    const { plan } = stage;
    const blocked = blocker(plan);
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          <span className="font-medium break-all">{plan.label}</span>:{" "}
          {plural(plan.files.length, "file")} to send ({bytes(plan.totalBytes)})
        </p>
        <Skipped plan={plan} extra={[]} />
        {blocked && <ErrorText message={blocked} />}
        {plan.refused.length > 0 && (
          <PathList
            lines={plan.refused.map((r) => ({ path: r.path, text: refusalText[r.refusal] }))}
            total={plan.refusedCount}
          />
        )}
        {upload.error && <Failure failure={upload.error.failure} />}
        <div className="flex flex-wrap gap-2">
          {!blocked && (
            <Button onClick={() => send(plan)} disabled={upload.isPending}>
              {upload.error ? "Try again" : "Send and scan"}
            </Button>
          )}
          {choose}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {choose}
      {stage.kind === "cancelled" && (
        <p className="text-xs text-muted-foreground">
          Upload cancelled. Nothing was scanned, and patchit removed what it had received.
        </p>
      )}
    </div>
  );
}
