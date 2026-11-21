import { Upload } from "lucide-react";
import { useState } from "react";
import type { UploadProgress } from "@/api/client";
import { useUploadFolder } from "@/api/mutations-sources";
import { usePrototype } from "@/api/provider";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { bytes, plural } from "@/lib/format";
import { go } from "@/lib/use-route";

export function FolderUpload() {
  const sample = usePrototype()?.sampleFolder ?? null;
  const upload = useUploadFolder();
  const [progress, setProgress] = useState<UploadProgress | null>(null);

  // The folder picker comes with the sources screen; until then only the prototype sends one
  if (!sample) {
    return (
      <div className="flex flex-col gap-2">
        <Button disabled className="self-start">
          <Upload />
          Choose a folder
        </Button>
        <p className="text-xs text-muted-foreground">
          Picking a folder isn't available in this build yet.
        </p>
      </div>
    );
  }

  const total = sample.files.length;
  const totalBytes = sample.files.reduce((sum, f) => sum + f.bytes, 0);
  const start = () => {
    setProgress({ sentFiles: 0, sentBytes: 0, skipped: [] });
    upload.mutate(
      { input: { label: sample.label, files: sample.files }, onProgress: setProgress },
      {
        onSuccess: ({ scanId }) => go({ name: "scan", scanId }),
        onError: () => setProgress(null),
      },
    );
  };

  if (progress !== null) {
    const pct = Math.round((progress.sentFiles / total) * 100);
    return (
      <div className="flex flex-col gap-2" aria-live="polite">
        <p className="text-sm">
          Sending {sample.label}: {progress.sentFiles} of {plural(total, "file")} (
          {bytes(totalBytes)})
        </p>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full origin-left bg-primary transition-transform"
            style={{ transform: `scaleX(${pct / 100})` }}
          />
        </div>
        <p className="text-xs text-muted-foreground">Skipped: {sample.skipped.join(", ")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Button onClick={start} className="self-start">
        <Upload />
        Choose a folder
      </Button>
      <p className="text-xs text-muted-foreground">
        Prototype: this sends a sample folder of {plural(total, "file")}.
      </p>
      {upload.error && <Failure failure={upload.error.failure} />}
    </div>
  );
}
