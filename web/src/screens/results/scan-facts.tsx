import type { ScanStatus } from "@patchit/core/api/common";
import type { ScanDetail } from "@patchit/core/api/scans";
import { Field, HeaderSection, UntrustedText } from "@/components/bits";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatDateTime, plural } from "@/lib/format";
import { shownSkips } from "@/screens/results/skips";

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

// When more were found than the scan lists (DESIGN.md §5.9, §6.5)
function MoreLine({ listed, count, noun }: { listed: number; count: number; noun: string }) {
  if (count <= listed) return null;
  return (
    <p className="mt-2 text-sm text-muted-foreground">
      {`Showing ${listed.toLocaleString("en-GB")} of ${count.toLocaleString("en-GB")} ${noun}.`}
    </p>
  );
}

// The data the scan used (DESIGN.md §7.3); a running scan knows it only when it finishes
export function DataDates({ data, status }: { data: ScanDetail["data"]; status: ScanStatus }) {
  const pending = status === "queued" || status === "running";
  const missing = pending ? "Known when the scan finishes" : "Not available";
  return (
    <HeaderSection title="Data used">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Field label="OSV">
          {data.osv.mode === "online"
            ? "Online, live from OSV.dev"
            : `Offline database of ${data.osv.databaseAt ? formatDateTime(data.osv.databaseAt) : "unknown date"}`}
        </Field>
        <Field label="CISA KEV">
          {data.kev
            ? `Catalogue ${data.kev.catalogVersion}, fetched ${formatDateTime(data.kev.fetchedAt)}`
            : missing}
        </Field>
        <Field label="EPSS">
          {data.epss
            ? `Scores of ${formatDate(data.epss.scoreDate)} (model ${data.epss.modelVersion})`
            : missing}
        </Field>
      </dl>
      {status === "done" && (!data.kev || !data.epss) && (
        <p className="mt-3 text-sm text-muted-foreground">
          KEV and EPSS not available, so findings are ranked by the other signals.
        </p>
      )}
    </HeaderSection>
  );
}

// What the scan noticed beyond the lanes, in patchit's own words
export function Notes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <HeaderSection title="Notes">
      <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
        {notes.map((note) => (
          <li key={note}>
            <UntrustedText text={note} />
          </li>
        ))}
      </ul>
    </HeaderSection>
  );
}

// DESIGN.md §5.9: the repository's own scanner configs are listed, never passed to a scanner
export function RepoConfigs({
  configs,
  count,
}: {
  configs: ScanDetail["repoConfigs"];
  count: number;
}) {
  if (configs.length === 0 && count === 0) return null;
  return (
    <HeaderSection
      title="The repository's own scanner configs"
      description="patchit runs every scanner with its own settings, so a repository can't hide its findings."
    >
      <ul className="divide-y border-y">
        {configs.map((c) => (
          <li
            key={`${c.scanner}:${c.path}`}
            className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5 text-sm"
          >
            <span className="font-mono break-all">{c.path}</span>
            <span className="text-muted-foreground">({scannerName[c.scanner]})</span>
            <Badge variant="outline">listed, not obeyed</Badge>
          </li>
        ))}
      </ul>
      <MoreLine listed={configs.length} count={count} noun="config files" />
    </HeaderSection>
  );
}

// DESIGN.md §6.4: only skips beyond the defaults are listed
export function Skipped({ scan }: { scan: ScanDetail }) {
  const shown = shownSkips(scan);
  if (shown === null) return null;
  const { paths, unlisted } = shown;
  return (
    <HeaderSection
      title={unlisted > 0 ? "Skipped paths" : `Skipped ${plural(paths.length, "path")}`}
    >
      {paths.length > 0 && (
        <ul className="max-h-80 divide-y overflow-y-auto border-y text-sm">
          {paths.map((s) => (
            <li key={s.path} className="py-2">
              <span className="font-mono break-all">{s.path}</span>
              <span className="text-muted-foreground">: {skipText[s.reason]}</span>
            </li>
          ))}
        </ul>
      )}
      {unlisted > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {`${plural(unlisted, "more path")} skipped, not listed.`}
        </p>
      )}
    </HeaderSection>
  );
}
