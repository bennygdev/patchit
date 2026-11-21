import { useAllScans } from "@/api/queries";
import { Blankslate, PageHeader } from "@/components/bits";
import { ScanStatusText } from "@/components/signals";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { go } from "@/lib/use-route";

const triggerText = { user: "You", verify: "Rescan to verify", daily: "Daily" } as const;

// Every scan of every saved repository, newest first: the scan history
export function ScanList() {
  const scans = useAllScans(3000);

  if (scans.isPending) return <PageSkeleton what="scans" />;
  if (scans.isError) {
    return (
      <>
        <PageHeader title="Scans" />
        <QueryFailure failure={scans.error.failure} what="scans" onRetry={() => scans.refetch()} />
      </>
    );
  }
  const list = scans.data;

  return (
    <>
      <PageHeader
        title="Scans"
        description="Every scan is kept, so you can look back at any of them."
      />
      {list.length === 0 ? (
        <Blankslate
          title="No scans yet"
          action={<Button onClick={() => go({ name: "welcome" })}>Add a repository</Button>}
        >
          Scan a folder or a GitHub repository to see it here.
        </Blankslate>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {list.map((scan) => (
            <li key={scan.id}>
              <a
                href={href({ name: "scan", scanId: scan.id })}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/50"
              >
                <span className="min-w-0 flex-1 truncate font-medium">{scan.source.label}</span>
                <ScanStatusText status={scan.status} />
                <span className="text-sm text-muted-foreground">
                  {triggerText[scan.trigger]} · {formatDateTime(scan.startedAt)}
                </span>
                <span className="w-full text-sm text-muted-foreground sm:w-28 sm:text-right">
                  {scan.counts
                    ? `${scan.counts.open} open`
                    : scan.status === "failed"
                      ? "No results"
                      : "—"}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
