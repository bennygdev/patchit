import type { ScanSummary } from "@patchit/core/api/scans";
import { useQuery } from "@tanstack/react-query";
import { useApi } from "@/api/provider";
import { Blankslate, Failure, Loading, PageHeader } from "@/components/bits";
import { ScanStatusText } from "@/components/signals";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { href } from "@/lib/nav";
import { go } from "@/lib/use-route";

const triggerText = { user: "You", verify: "Rescan to verify", daily: "Daily" } as const;

// Every scan of every saved repository, newest first: the scan history
export function ScanList() {
  const api = useApi();
  const scans = useQuery({
    queryKey: ["scans", "all"],
    queryFn: async () => {
      const repos = await api.listRepos();
      if (!repos.ok) return repos;
      const lists = await Promise.all(repos.data.repos.map((r) => api.listScans(r.id)));
      const all: ScanSummary[] = lists.flatMap((l) => (l.ok ? l.data.scans : []));
      all.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      return { ok: true as const, data: all };
    },
    refetchInterval: 3000,
  });

  if (!scans.data) return <Loading what="scans" />;
  if (!scans.data.ok) return <Failure failure={scans.data.failure} />;
  const list = scans.data.data;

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
