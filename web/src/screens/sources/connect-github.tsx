import type { DeviceFlowStart } from "@patchit/core/api/github";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useCallback, useState } from "react";
import { useCancelDeviceFlow, useConnectPat, useStartDeviceFlow } from "@/api/mutations-sources";
import { useGithub } from "@/api/queries";
import { queryKeys } from "@/api/query-keys";
import { Failure, OutLink, PageHeader, Section } from "@/components/bits";
import { PageSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DeviceCode } from "@/screens/sources/device-code";
import { GithubRepos } from "@/screens/sources/github-repos";

// A fine-grained token is the fallback; the value is sent once and not kept here
function PatForm({ onConnected }: { onConnected: () => void }) {
  const [token, setToken] = useState("");
  const connect = useConnectPat();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const value = token.trim();
        setToken("");
        if (value) connect.mutate(value, { onSuccess: onConnected });
      }}
    >
      <Label htmlFor="pat">Fine-grained personal access token</Label>
      <div className="flex gap-2">
        <Input
          id="pat"
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          autoComplete="off"
          placeholder="github_pat_…"
        />
        <Button type="submit" variant="outline" disabled={!token.trim() || connect.isPending}>
          Connect
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Give it Contents: read on the repositories you want scanned, and nothing else.
      </p>
      {connect.error && <Failure failure={connect.error.failure} />}
    </form>
  );
}

// Screen 2: GitHub's device flow, then the repository list
export function ConnectGithub() {
  const queryClient = useQueryClient();
  const github = useGithub();
  const [flow, setFlow] = useState<DeviceFlowStart | null>(null);
  const [showPat, setShowPat] = useState(false);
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
  const failure = start.error?.failure ?? cancelFlow.error?.failure ?? null;

  return (
    <>
      <PageHeader
        title="Connect GitHub"
        description="Read-only: patchit can read code and metadata, nothing else."
      />
      {status.connected ? (
        <Section title="Your repositories">
          <p className="mb-4 flex items-center gap-2 text-sm">
            <CheckCircle2 className="size-4 text-success" />
            Connected as <span className="font-medium">{status.login}</span>
          </p>
          <GithubRepos />
        </Section>
      ) : (
        <div className="flex flex-col gap-4">
          <Section title="Sign in with a code">
            {flow ? (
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
                </p>
                <Button onClick={restart} disabled={start.isPending}>
                  Get a code
                </Button>
              </div>
            )}
            {failure && <Failure failure={failure} />}
          </Section>
          <Section title="Or use a token">
            {showPat ? (
              <PatForm onConnected={connected} />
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
