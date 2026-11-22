import type { DeviceFlowStart } from "@patchit/core/api/github";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { useCallback, useState } from "react";
import { useCancelDeviceFlow, useStartDeviceFlow } from "@/api/mutations-sources";
import { useAppInfo, useGithub, useSettings } from "@/api/queries";
import { queryKeys } from "@/api/query-keys";
import { Failure, OutLink, PageHeader, Section } from "@/components/bits";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { href } from "@/lib/nav";
import { DeviceCode } from "@/screens/sources/device-code";
import { GithubRepos } from "@/screens/sources/github-repos";
import { PatForm } from "@/screens/sources/pat-form";

// DESIGN.md §11.4: with no client ID, the device flow can't start and a token is the way in
function NotConfigured() {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-medium">Sign-in with a code isn't set up in this copy of patchit</p>
      <p className="text-muted-foreground">
        It needs a GitHub App, and none is configured yet. Use a fine-grained token below, or add
        your own GitHub App's client ID in{" "}
        <a
          href={href({ name: "settings" })}
          className="underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
        >
          Settings
        </a>
        .
      </p>
    </div>
  );
}

function TokenWarning({ text }: { text: string }) {
  return (
    <p
      role="status"
      className="mb-4 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      {text}
    </p>
  );
}

// Screen 2: GitHub's device flow, then the repository list
export function ConnectGithub() {
  const queryClient = useQueryClient();
  const github = useGithub();
  const app = useAppInfo().data;
  const settings = useSettings().data;
  const [flow, setFlow] = useState<DeviceFlowStart | null>(null);
  const [showPat, setShowPat] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const start = useStartDeviceFlow();
  const cancelFlow = useCancelDeviceFlow();
  const restart = () => start.mutate(undefined, { onSuccess: setFlow });
  const cancel = () => {
    if (flow) cancelFlow.mutate(flow.flowId);
  };
  // Keep the code on screen until the connection shows, so nothing flickers back
  const connected = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.github });
    await queryClient.invalidateQueries({ queryKey: queryKeys.settings });
    setFlow(null);
  }, [queryClient]);

  if (github.isPending) return <PageSkeleton what="GitHub" rows={2} />;
  if (github.isError) {
    return (
      <>
        <PageHeader title="Connect GitHub" />
        <QueryFailure
          failure={github.error.failure}
          what="GitHub"
          onRetry={() => github.refetch()}
        />
      </>
    );
  }
  const status = github.data;
  const noApp =
    app?.features.githubApp === false ||
    start.error?.failure.error.code === "github_app_not_configured";
  const failure = noApp ? null : (start.error?.failure ?? cancelFlow.error?.failure ?? null);
  // DESIGN.md §11.4: trusting an app's owner is a question only for the project's app
  const projectApp = settings?.github.usingOwnApp === false;

  return (
    <>
      <PageHeader
        title="Connect GitHub"
        description="Read-only: patchit can read code and metadata, nothing else."
      />
      {status.connected ? (
        <Section title="Your repositories">
          {warning && <TokenWarning text={warning} />}
          <p className="mb-4 flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-4 text-success" />
            Connected as <span className="font-medium">{status.login}</span>
            {status.method === "pat" && <span className="text-muted-foreground">with a token</span>}
          </p>
          <GithubRepos />
        </Section>
      ) : (
        <div className="flex flex-col gap-4">
          <Section title="Sign in with a code">
            {noApp ? (
              <NotConfigured />
            ) : flow ? (
              <DeviceCode
                key={flow.flowId}
                flow={flow}
                onCancel={cancel}
                onRestart={restart}
                onConnected={connected}
              />
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-muted-foreground">
                  GitHub shows you which permissions the app gets before you agree.
                  {projectApp &&
                    " As with any GitHub App, its owner could read the repositories it's installed on; a fine-grained token, or your own app, avoids trusting them."}
                </p>
                <Button onClick={restart} disabled={start.isPending}>
                  Get a code
                </Button>
              </div>
            )}
            {failure && <Failure failure={failure} />}
          </Section>
          <Section title="Or use a token">
            {showPat || noApp ? (
              <PatForm
                onConnected={(text) => {
                  setWarning(text);
                  void connected();
                }}
              />
            ) : (
              <Button variant="outline" onClick={() => setShowPat(true)}>
                Use a fine-grained token instead
              </Button>
            )}
          </Section>
          <p className="text-sm text-muted-foreground">
            To revoke patchit later, go to{" "}
            <OutLink href={status.revokeUrl}>GitHub's authorised apps</OutLink>.
          </p>
        </div>
      )}
    </>
  );
}
