import { FolderGit2, FolderOpen, ShieldCheck } from "lucide-react";
import { useAppInfo, useGithub } from "@/api/queries";
import { PageHeader } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { go } from "@/lib/use-route";
import { FirstRunSteps } from "@/screens/sources/first-run-steps";
import { FolderUpload } from "@/screens/sources/folder-upload";
import { LocalPath, MountedPath } from "@/screens/sources/local-path";

// Screen 1: two ways in, and no account needed for the first
export function Welcome({ firstRun = false }: { firstRun?: boolean }) {
  const app = useAppInfo().data;
  const github = useGithub().data;

  return (
    <>
      {firstRun ? (
        <>
          <PageHeader
            title={
              <span className="flex items-center gap-3">
                <Logo className="size-8 shrink-0 md:size-9" />
                Welcome to patchit
              </span>
            }
            description="Find what attackers are using in your code first, and fix it with your own coding agent."
          />
          <FirstRunSteps />
        </>
      ) : (
        <PageHeader
          title="Add a repository"
          description="patchit runs OSV-Scanner, Betterleaks and zizmor on this computer, ranks what they find, and writes a fix prompt for your own coding agent."
        />
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FolderOpen className="size-5 text-primary" />
              Scan a folder
            </CardTitle>
            <CardDescription>
              Pick a project folder. Its files go only to patchit on this computer. node_modules,
              .git, target, dist, build, vendor and .venv folders are skipped without being read.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <FolderUpload />
            {app?.mode === "npx" && <LocalPath platform={app.platform} />}
            {app?.mode === "docker" && <MountedPath app={app} />}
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
