import type { AppInfo } from "@patchit/core/api/app";
import { useId, useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useAddAndScan } from "@/api/mutations-sources";
import { Failure } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { go } from "@/lib/use-route";

// already_exists names the saved repository (DESIGN.md §16.2), so the user can open it
function savedRepoId(failure: ApiFailure): string | null {
  if (failure.error.code !== "already_exists") return null;
  const detail = failure.error.details[0];
  return detail && "repoId" in detail ? detail.repoId : null;
}

function PathFailure({ failure }: { failure: ApiFailure }) {
  const repoId = savedRepoId(failure);
  return (
    <div className="flex flex-col items-start gap-2">
      <Failure failure={failure} />
      {repoId && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => go({ name: "findings", repoId, fingerprint: null })}
        >
          Open it
        </Button>
      )}
    </div>
  );
}

function usePathScan() {
  const add = useAddAndScan();
  const submit = (path: string) =>
    add.mutate(
      { kind: "local", path },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );
  return { add, submit };
}

// npx: any folder this computer can read (DESIGN.md §2.2, §6.3)
export function LocalPath({ platform }: { platform: string }) {
  const id = useId();
  const [path, setPath] = useState("");
  const { add, submit } = usePathScan();
  const example = platform.startsWith("win32")
    ? "C:\\Users\\you\\code\\project"
    : "/home/you/code/project";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (path.trim()) submit(path.trim());
      }}
    >
      <Label htmlFor={id}>Or add a local path</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder={example}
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
      {add.error && <PathFailure failure={add.error.failure} />}
    </form>
  );
}

// Docker: only the folder mounted at /src when the container started (DESIGN.md §2.2)
export function MountedPath({ app }: { app: AppInfo }) {
  const id = useId();
  const root = app.localRoots?.[0] ?? "/src";
  const [sub, setSub] = useState("");
  const { add, submit } = usePathScan();
  const folder = sub.trim().replace(/^\/+|\/+$/g, "");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit(folder ? `${root}/${folder}` : root);
      }}
    >
      <Label htmlFor={id}>Or scan the mounted folder</Label>
      <p className="text-xs text-muted-foreground">
        In Docker, patchit can read only the folder you mounted at {root} when you started it, for
        example <code className="font-mono">-v ~/code/project:{root}:ro</code>. Leave the box empty
        to scan all of it, or name a folder inside.
      </p>
      <div className="flex gap-2">
        <div className="flex min-w-0 flex-1 items-center rounded-lg border border-input font-mono text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
          <span className="pl-2.5 text-muted-foreground">{root}/</span>
          <Input
            id={id}
            value={sub}
            onChange={(e) => setSub(e.target.value)}
            placeholder="project"
            autoComplete="off"
            spellCheck={false}
            className="border-0 bg-transparent pl-0.5 font-mono focus-visible:ring-0 dark:bg-transparent"
          />
        </div>
        <Button type="submit" variant="outline" disabled={add.isPending}>
          Scan
        </Button>
      </div>
      {add.error && <PathFailure failure={add.error.failure} />}
    </form>
  );
}
