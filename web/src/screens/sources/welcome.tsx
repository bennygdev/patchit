import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderGit2, FolderOpen, ShieldCheck } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { dataOf, useApi } from "@/api/provider";
import { Failure, PageHeader } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { go } from "@/lib/use-route";
import { FolderUpload } from "@/screens/sources/folder-upload";

function LocalPath() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [path, setPath] = useState("");
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const add = useMutation({
    mutationFn: async () => {
      const created = await api.createRepo({ kind: "local", path: path.trim() });
      if (!created.ok) return created;
      return api.startScan(created.data.repo.id, { history: false, trigger: "user" });
    },
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      void queryClient.invalidateQueries();
      go({ name: "scan", scanId: result.data.scanId });
    },
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (path.trim()) add.mutate();
      }}
    >
      <Label htmlFor="local-path">Or type a folder path</Label>
      <div className="flex gap-2">
        <Input
          id="local-path"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder="C:\Users\you\code\project"
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
        />
        <Button type="submit" variant="outline" disabled={!path.trim() || add.isPending}>
          Scan
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Scanned in place. patchit never writes into the folder.
      </p>
      {failure && <Failure failure={failure} />}
    </form>
  );
}

// Screen 1: two ways in, and no account needed for the first
export function Welcome({ firstRun = false }: { firstRun?: boolean }) {
  const api = useApi();
  const app = dataOf(useQuery({ queryKey: ["app"], queryFn: () => api.getApp() }).data);
  const github = dataOf(useQuery({ queryKey: ["github"], queryFn: () => api.getGithub() }).data);

  return (
    <>
      <PageHeader
        title={firstRun ? "Welcome to patchit" : "Add a repository"}
        description="patchit runs OSV-Scanner, Betterleaks and zizmor on this computer, ranks what they find, and writes a fix prompt for your own coding agent."
      />
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderOpen className="size-5 text-primary" />
              Scan a folder
            </CardTitle>
            <CardDescription>
              Pick a project folder. Its files go only to patchit on this computer. node_modules,
              .git, dist and build folders are skipped.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <FolderUpload />
            {app?.mode === "npx" && <LocalPath />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderGit2 className="size-5 text-primary" />
              Connect GitHub (read-only)
            </CardTitle>
            <CardDescription>
              patchit asks GitHub to read code only: no writes, no webhooks. You choose which
              repositories it can see.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => go({ name: "github" })}>
              {github?.connected ? "Choose repositories" : "Connect GitHub"}
            </Button>
            {github?.connected && github.login && (
              <p className="mt-2 text-xs text-muted-foreground">Connected as {github.login}</p>
            )}
          </CardContent>
        </Card>
      </div>
      <p className="mt-6 flex items-start gap-2 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" />
        patchit never runs your project's code. In online mode, package names and versions go to
        OSV.dev; nothing else about your code leaves this computer unless you turn on AI
        explanations, and you see what's sent first.
      </p>
    </>
  );
}
