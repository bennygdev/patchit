import type { RepoSummary } from "@patchit/core/api/repos";
import { useForgetRepo } from "@/api/mutations-sources";
import { useRepoScans } from "@/api/queries";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { plural } from "@/lib/format";

function untouched(repo: RepoSummary): string {
  if (repo.kind === "github") return "The repository on GitHub isn't touched.";
  if (repo.kind === "local") return "The folder itself isn't touched.";
  return "The folder you picked isn't touched.";
}

// Only mounted while the dialog is open, so the scan count is fetched only when asked
function ForgetBody({ repo, onDone }: { repo: RepoSummary; onDone: () => void }) {
  const scans = useRepoScans(repo.id);
  const forget = useForgetRepo();
  const count = scans.data?.scans.length;
  const what = count === undefined ? "its scans" : plural(count, "scan");
  return (
    <>
      <DialogHeader>
        <DialogTitle className="break-words">Forget {repo.label}?</DialogTitle>
        <DialogDescription>
          This deletes {what}, its ignores, baseline and AI explanations from this computer
          {repo.dailyRescan && repo.kind !== "upload" ? ", and stops its daily re-scan" : ""}. It
          can't be undone. {untouched(repo)} Your keys and GitHub connection stay.
        </DialogDescription>
      </DialogHeader>
      {forget.error && <Failure failure={forget.error.failure} />}
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Keep it
        </Button>
        <Button
          variant="destructive"
          disabled={forget.isPending}
          onClick={() => forget.mutate(repo.id, { onSuccess: onDone })}
        >
          Forget this repository
        </Button>
      </DialogFooter>
    </>
  );
}

// DESIGN.md §12.6: Forget can't be undone, so it always asks first
export function ForgetRepo({
  repo,
  open,
  onOpenChange,
}: {
  repo: RepoSummary;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {open && <ForgetBody repo={repo} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
