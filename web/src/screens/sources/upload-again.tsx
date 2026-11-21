import { FolderOpen } from "lucide-react";
import { useRepo } from "@/api/queries";
import { Blankslate, PageHeader } from "@/components/bits";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FolderUpload } from "@/screens/sources/folder-upload";

// DESIGN.md §6.2: an upload is scanned once, so the next scan of it starts from a new pick
export function UploadAgain({ repoId }: { repoId: string }) {
  const repo = useRepo(repoId);
  if (repo.isPending) return <PageSkeleton what="the repository" rows={1} />;
  if (repo.isError) {
    return (
      <QueryFailure
        failure={repo.error.failure}
        what="the repository"
        onRetry={() => repo.refetch()}
      />
    );
  }
  const { label, kind } = repo.data.repo;
  if (kind !== "upload") {
    return (
      <Blankslate title="Not an uploaded folder">
        {label} is scanned where it is, so there's nothing to upload. Scan it from its page.
      </Blankslate>
    );
  }
  return (
    <>
      <PageHeader
        title={`Upload ${label} again`}
        description="Pick the folder again to scan it. The new scan joins this repository's history, so you see what's new and what's fixed."
      />
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FolderOpen className="size-5 text-primary" />
            Pick the folder
          </CardTitle>
          <CardDescription>
            Its files go only to patchit on this computer. node_modules, .git, target, dist, build,
            vendor and .venv folders are skipped without being read.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FolderUpload repoId={repoId} />
        </CardContent>
      </Card>
    </>
  );
}
