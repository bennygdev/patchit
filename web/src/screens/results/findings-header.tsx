import type { RepoSummary } from "@patchit/core/api/repos";
import type { ReactNode } from "react";
import { CopyButton } from "@/components/bits";
import { SourceIcon, sourceText } from "@/components/source-icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { shortPath } from "@/lib/short-path";

// Where the repository came from, in words, before the scan's own line
function Source({ repo }: { repo: Pick<RepoSummary, "kind" | "local"> }) {
  if (repo.kind === "local" && repo.local) {
    const { path } = repo.local;
    return (
      <>
        {sourceText.local}{" "}
        <Tooltip>
          <TooltipTrigger render={<span className="font-mono text-[11.5px] break-all" />}>
            <span aria-hidden="true">{shortPath(path)}</span>
            <span className="sr-only">{path}</span>
          </TooltipTrigger>
          <TooltipContent className="max-w-lg font-mono break-all">{path}</TooltipContent>
        </Tooltip>
        <span className="-mr-1 inline-flex align-middle">
          <CopyButton text={path} label="Copy the folder's path" iconOnly />
        </span>
        .{" "}
      </>
    );
  }
  return <>{sourceText[repo.kind]}. </>;
}

// The findings page's header: the source icon, the repository's name and one line about the scan
export function FindingsHeader({
  repo,
  title,
  line,
  short,
  actions,
}: {
  repo: Pick<RepoSummary, "kind" | "local"> | null;
  title: string;
  line?: ReactNode;
  short?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 basis-80 items-center gap-3">
        {repo && <SourceIcon kind={repo.kind} className="max-md:size-8" />}
        <div className="min-w-0">
          <h1 className="font-display text-[21px] leading-[1.15] font-[650] font-stretch-[112%] tracking-[-0.02em] break-words md:text-[28px]">
            {title}
          </h1>
          {line && (
            <p className="mt-0.5 text-muted-foreground max-md:hidden">
              {repo && <Source repo={repo} />}
              {line}
            </p>
          )}
        </div>
      </div>
      {short && <p className="-mt-2 w-full text-muted-foreground md:hidden">{short}</p>}
      {actions && <div className="flex flex-wrap gap-2 md:pt-1">{actions}</div>}
    </div>
  );
}
