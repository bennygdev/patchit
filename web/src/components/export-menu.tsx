import { Download } from "lucide-react";
import { useExportFile } from "@/api/mutations-sources";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

function save(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// JSON and SARIF files (DESIGN.md §15), fetched first so a failure shows here, not as a file
export function ExportMenu({ repoId }: { repoId: string }) {
  const exportFile = useExportFile();
  const pick = (format: "json" | "sarif") =>
    exportFile.mutate(
      { repoId, query: { format, scan: "latest" } },
      { onSuccess: ({ name, blob }) => save(name, blob) },
    );
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" disabled={exportFile.isPending} />}>
          <Download />
          Export
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => pick("json")}>
            JSON (patchit's own format)
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => pick("sarif")}>
            SARIF 2.1.0 (for GitHub code scanning)
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {exportFile.error && (
        <div className="max-w-xs text-right">
          <Failure failure={exportFile.error.failure} />
        </div>
      )}
    </div>
  );
}
