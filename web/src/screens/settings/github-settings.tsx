import type { Settings } from "@patchit/core/api/settings";
import { CheckCircle2 } from "lucide-react";
import { useId, useState } from "react";
import { useDisconnectGithub } from "@/api/mutations-sources";
import { usePatchSettings } from "@/api/mutations-system";
import { useGithub } from "@/api/queries";
import { ErrorText, Failure, HeaderSection, OutLink } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/format";
import { go } from "@/lib/use-route";
import { type GithubAppInput, parseGithubApp } from "@/screens/settings/logic";
import { SavedNote, useSaved } from "@/screens/settings/saved";

type AppProblem = Extract<GithubAppInput, { ok: false }>;

// DESIGN.md §11.4, §16.14: sign-in with a code through the user's own GitHub App
function GithubAppFields({ github }: { github: Settings["github"] }) {
  const id = useId();
  const patch = usePatchSettings();
  const [problem, setProblem] = useState<AppProblem | null>(null);
  const { saved, flash } = useSaved();
  return (
    <form
      className="flex flex-col gap-2 border-t pt-4 text-sm"
      onChange={() => setProblem(null)}
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const text = (name: string) => {
          const value = form.get(name);
          return typeof value === "string" ? value : "";
        };
        const parsed = parseGithubApp(text("clientId"), text("appSlug"));
        setProblem(parsed.ok ? null : parsed);
        if (parsed.ok) patch.mutate({ github: parsed.patch }, { onSuccess: flash });
      }}
    >
      <p className="font-medium">Your own GitHub App</p>
      <p className="text-muted-foreground">
        For sign-in with a code. The app needs Contents and Metadata read-only, Device Flow on, and
        no webhooks. Changing it signs you out of the old app; an empty client ID stops using your
        own.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-client`}>Client ID</Label>
          <Input
            key={github.clientId ?? ""}
            id={`${id}-client`}
            name="clientId"
            defaultValue={github.clientId ?? ""}
            className="font-mono"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problem?.field === "clientId"}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-slug`}>App name in its address (optional)</Label>
          <Input
            key={github.appSlug ?? ""}
            id={`${id}-slug`}
            name="appSlug"
            defaultValue={github.appSlug ?? ""}
            placeholder="github.com/apps/<name>"
            className="font-mono"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={problem?.field === "appSlug"}
          />
        </div>
      </div>
      {problem && <ErrorText message={problem.message} />}
      {patch.error && <Failure failure={patch.error.failure} />}
      <div className="flex items-center gap-3">
        <Button type="submit" variant="outline" disabled={patch.isPending}>
          Save
        </Button>
        <SavedNote saved={saved} />
      </div>
    </form>
  );
}

// DESIGN.md §11.4: who is connected and how; Disconnect deletes the token here only
export function GithubSettings({ settings }: { settings: Settings }) {
  const query = useGithub();
  const disconnect = useDisconnectGithub();
  if (query.isError) {
    return (
      <HeaderSection id="github" title="GitHub">
        <QueryFailure
          failure={query.error.failure}
          what="the GitHub connection"
          onRetry={() => query.refetch()}
        />
      </HeaderSection>
    );
  }
  if (query.isPending) {
    return (
      <HeaderSection id="github" title="GitHub">
        <LineSkeleton what="the GitHub connection" />
      </HeaderSection>
    );
  }
  const github = query.data;
  return (
    <HeaderSection id="github" title="GitHub">
      {github.connected ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <CheckCircle2 className="size-4 text-success" />
            Connected as <span className="font-medium">{github.login}</span>, read-only,{" "}
            {github.method === "app" ? "through the GitHub App" : "with a fine-grained token"}
          </p>
          {github.accessExpiresAt ? (
            <p className="text-muted-foreground">
              The access token renews itself; it expires {formatDateTime(github.accessExpiresAt)}.
              {github.refreshExpiresAt &&
                ` You'll sign in again after ${formatDateTime(github.refreshExpiresAt)}.`}
            </p>
          ) : (
            github.method === "pat" && (
              <p className="text-muted-foreground">
                The token lasts as long as you set it to on GitHub.
              </p>
            )
          )}
          <div className="flex flex-wrap items-center gap-3">
            {github.installUrl && (
              <OutLink href={github.installUrl}>Choose repositories on GitHub</OutLink>
            )}
            <Button
              variant="outline"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate()}
            >
              Disconnect
            </Button>
          </div>
          {disconnect.error && <Failure failure={disconnect.error.failure} />}
          <p className="text-xs text-muted-foreground">
            Disconnect deletes the token here. To revoke it at GitHub too, use{" "}
            <OutLink href={github.revokeUrl}>GitHub's authorised apps</OutLink>.
          </p>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p className="text-muted-foreground">Not connected.</p>
          <Button onClick={() => go({ name: "github" })}>Connect GitHub</Button>
        </div>
      )}
      <div className="mt-4">
        <GithubAppFields github={settings.github} />
      </div>
    </HeaderSection>
  );
}
