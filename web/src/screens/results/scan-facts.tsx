import type { ScanDetail } from "@patchit/core/api/scans";
import { Field, Section } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatDateTime } from "@/lib/format";

const scannerName = { "osv-scanner": "OSV-Scanner", betterleaks: "Betterleaks", zizmor: "zizmor" };
const skipText = {
  symlink: "symbolic link",
  hardlink: "hard link",
  device: "device file",
  case_clash: "same name in another case",
  reserved_name: "name Windows can't create",
  too_long: "path too long",
  default_skip: "skipped by default",
  too_large: "file too large",
} as const;

// The data the scan used (DESIGN.md §7.3)
export function DataDates({ data }: { data: ScanDetail["data"] }) {
  return (
    <Section title="Data used">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Field label="OSV">
          {data.osv.mode === "online"
            ? "Online, live from OSV.dev"
            : `Offline database of ${data.osv.databaseAt ? formatDateTime(data.osv.databaseAt) : "unknown date"}`}
        </Field>
        <Field label="CISA KEV">
          {data.kev
            ? `Catalogue ${data.kev.catalogVersion}, fetched ${formatDateTime(data.kev.fetchedAt)}`
            : "Not available"}
        </Field>
        <Field label="EPSS">
          {data.epss
            ? `Scores of ${formatDate(data.epss.scoreDate)} (model ${data.epss.modelVersion})`
            : "Not available"}
        </Field>
      </dl>
      {(!data.kev || !data.epss) && (
        <p className="mt-3 text-sm text-muted-foreground">
          KEV and EPSS not available, so findings are ranked by the other signals.
        </p>
      )}
    </Section>
  );
}

// DESIGN.md §5.9: the repository's own scanner configs are listed, never passed to a scanner
export function RepoConfigs({ configs }: { configs: ScanDetail["repoConfigs"] }) {
  if (configs.length === 0) return null;
  return (
    <Section
      title="The repository's own scanner configs"
      description="patchit runs every scanner with its own settings, so a repository can't hide its findings."
    >
      <ul className="flex flex-col gap-2">
        {configs.map((c) => (
          <li key={c.path} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono break-all">{c.path}</span>
            <span className="text-muted-foreground">({scannerName[c.scanner]})</span>
            <Badge variant="outline">listed, not obeyed</Badge>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Skipped({ scan }: { scan: ScanDetail }) {
  if (scan.skippedCount === 0) return null;
  return (
    <Section title={`Skipped ${scan.skippedCount === 1 ? "1 path" : `${scan.skippedCount} paths`}`}>
      <ul className="flex flex-col gap-1 text-sm">
        {scan.skipped.map((s) => (
          <li key={s.path}>
            <span className="font-mono break-all">{s.path}</span>
            <span className="text-muted-foreground">: {skipText[s.reason]}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
