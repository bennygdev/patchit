import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { dataOf, useApi } from "@/api/provider";
import { Failure, Loading, OutLink, PageHeader, Section } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { go } from "@/lib/use-route";
import { AiSettings } from "@/screens/settings/ai-settings";
import { Health } from "@/screens/settings/health";
import { ReposSchedule } from "@/screens/settings/repos-schedule";

function GithubSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  const github = dataOf(useQuery({ queryKey: ["github"], queryFn: () => api.getGithub() }).data);
  const disconnect = useMutation({
    mutationFn: () => api.disconnectGithub(),
    onSuccess: () => void queryClient.invalidateQueries(),
  });
  if (!github) return null;
  return (
    <Section id="github" title="GitHub">
      {github.connected ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="flex items-center gap-2">
            <CheckCircle2 className="size-4 text-success" />
            Connected as <span className="font-medium">{github.login}</span>, read-only,{" "}
            {github.method === "app" ? "through the GitHub App" : "with a fine-grained token"}
          </p>
          {github.accessExpiresAt && (
            <p className="text-muted-foreground">
              The access token renews itself; it expires {formatDateTime(github.accessExpiresAt)}.
              {github.refreshExpiresAt &&
                ` You'll sign in again after ${formatDateTime(github.refreshExpiresAt)}.`}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {github.installUrl && (
              <OutLink href={github.installUrl}>Choose repositories on GitHub</OutLink>
            )}
            <Button variant="outline" onClick={() => disconnect.mutate()}>
              Disconnect
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Disconnect deletes the token here. To revoke it at GitHub too, use{" "}
            <OutLink href={github.revokeUrl}>GitHub's authorised apps</OutLink>.
          </p>
        </div>
      ) : (
        <Button onClick={() => go({ name: "github" })}>Connect GitHub</Button>
      )}
    </Section>
  );
}

// Screen 6: AI, scanner health and data, saved repositories and schedule, GitHub
export function Settings() {
  const api = useApi();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => api.getSettings() });
  if (!settings.data) return <Loading what="settings" />;
  if (!settings.data.ok) return <Failure failure={settings.data.failure} />;
  const value = settings.data.data;
  return (
    <>
      <PageHeader
        title="Settings"
        description="Everything stays on this computer. patchit has no telemetry."
      />
      <div className="flex flex-col gap-4">
        <AiSettings settings={value} />
        <Health settings={value} />
        <ReposSchedule settings={value} />
        <GithubSettings />
      </div>
    </>
  );
}
