import { Download } from "lucide-react";
import { useState } from "react";
import { useApi } from "@/api/provider";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const slug = (label: string) =>
  label
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

// JSON and SARIF files (DESIGN.md §15); the prototype names the file it would download
export function ExportMenu({ repoId, label }: { repoId: string; label: string }) {
  const api = useApi();
  const [note, setNote] = useState<string | null>(null);
  const pick = (format: "json" | "sarif") => {
    const url = api.exportUrl(repoId, { format, scan: "latest" });
    const date = new Date().toISOString().slice(0, 10);
    setNote(
      `Prototype: patchit would download patchit-${slug(label)}-${date}.${format} from ${url}`,
    );
  };
  return (
    <div className="flex flex-col items-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" />}>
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
      {note && (
        <p className="max-w-xs text-right text-xs break-all text-muted-foreground">{note}</p>
      )}
    </div>
  );
}
