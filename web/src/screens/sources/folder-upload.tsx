import { useQueryClient } from "@tanstack/react-query";
import { Upload } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useApi } from "@/api/provider";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { bytes, plural } from "@/lib/format";
import { go } from "@/lib/use-route";

// Prototype: a sample folder stands in for <input webkitdirectory>, so no real files are read
const SAMPLE = {
  label: "marketing-site",
  files: Array.from({ length: 412 }, (_, i) => ({ path: `src/file-${i}.ts`, bytes: 7_400 })),
  skipped: ["node_modules", ".git", "dist"],
};

export function FolderUpload() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState<number | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const total = SAMPLE.files.length;
  const totalBytes = SAMPLE.files.reduce((sum, f) => sum + f.bytes, 0);

  const start = async () => {
    setFailure(null);
    setSent(0);
    const result = await api.uploadFolder(SAMPLE.label, SAMPLE.files, setSent);
    if (!result.ok) {
      setSent(null);
      setFailure(result.failure);
      return;
    }
    void queryClient.invalidateQueries();
    go({ name: "scan", scanId: result.data.scanId });
  };

  if (sent !== null) {
    const pct = Math.round((sent / total) * 100);
    return (
      <div className="flex flex-col gap-2" aria-live="polite">
        <p className="text-sm">
          Sending {SAMPLE.label}: {sent} of {plural(total, "file")} ({bytes(totalBytes)})
        </p>
        <div className="h-2 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full origin-left bg-primary transition-transform"
            style={{ transform: `scaleX(${pct / 100})` }}
          />
        </div>
        <p className="text-xs text-muted-foreground">Skipped: {SAMPLE.skipped.join(", ")}</p>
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
      {failure && <Failure failure={failure} />}
    </div>
  );
}
