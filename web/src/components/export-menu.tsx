import { Download } from "lucide-react";
import { useExportFile } from "@/api/mutations-sources";
import { Failure } from "@/components/bits";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";
import { saveFile } from "@/lib/save-file";

type Format = "json" | "sarif";

// JSON and SARIF files (DESIGN.md §15), fetched first so a failure shows here, not as a file
export function useExport(repoId: string) {
  const exportFile = useExportFile();
  const pick = (format: Format) =>
    exportFile.mutate(
      { repoId, query: { format, scan: "latest" } },
      { onSuccess: ({ name, blob }) => saveFile(name, blob) },
    );
  return { pick, pending: exportFile.isPending, failure: exportFile.error?.failure ?? null };
}

export type Export = ReturnType<typeof useExport>;

// The two formats as a group inside another menu
export function ExportItems({ exporter }: { exporter: Export }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>Export</DropdownMenuLabel>
      <DropdownMenuItem disabled={exporter.pending} onClick={() => exporter.pick("json")}>
        <Download />
        JSON (patchit's own format)
      </DropdownMenuItem>
      <DropdownMenuItem disabled={exporter.pending} onClick={() => exporter.pick("sarif")}>
        <Download />
        SARIF 2.1.0 (for GitHub code scanning)
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

// A failed export on its own line, as wide as the buttons, so it never widens the header
export function ExportFailure({ exporter }: { exporter: Export }) {
  if (!exporter.failure) return null;
  return (
    <div className="w-0 min-w-full">
      <Failure failure={exporter.failure} />
    </div>
  );
}
