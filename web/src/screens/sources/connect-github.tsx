import type { DeviceFlowStart } from "@patchit/core/api/github";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useCallback, useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useApi } from "@/api/provider";
import { Failure, Loading, OutLink, PageHeader, Section } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DeviceCode } from "@/screens/sources/device-code";
import { GithubRepos } from "@/screens/sources/github-repos";

// A fine-grained token is the fallback; the value is sent once and not kept here
function PatForm({ onConnected }: { onConnected: () => void }) {
  const api = useApi();
  const [token, setToken] = useState("");
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const connect = useMutation({
    mutationFn: (value: string) => api.connectPat(value),
    onSuccess: (result) => {
      setToken("");
      if (!result.ok) return setFailure(result.failure);
      onConnected();
    },
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim()) connect.mutate(token.trim());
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
      {failure && <Failure failure={failure} />}
    </form>
  );
}

// Screen 2: GitHub's device flow, then the repository list
export function ConnectGithub() {
  const api = useApi();
  const queryClient = useQueryClient();
  const github = useQuery({ queryKey: ["github"], queryFn: () => api.getGithub() });
  const [flow, setFlow] = useState<DeviceFlowStart | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [showPat, setShowPat] = useState(false);

  const start = useMutation({
    mutationFn: () => api.startDeviceFlow(),
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      setFailure(null);
      setFlow(result.data);
    },
  });
  const cancel = async () => {
    if (flow) await api.cancelDeviceFlow(flow.flowId);
    void queryClient.invalidateQueries({ queryKey: ["device"] });
  };
  // Keep the code on screen until the connection shows, so nothing flickers back
  const connected = useCallback(async () => {
    await queryClient.invalidateQueries();
    setFlow(null);
  }, [queryClient]);

  if (!github.data) return <Loading what="GitHub" />;
  if (!github.data.ok) return <Failure failure={github.data.failure} />;
  const status = github.data.data;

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
                onRestart={() => start.mutate()}
                onConnected={connected}
              />
            ) : (
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-muted-foreground">
                  GitHub shows you which permissions the app gets before you agree.
                </p>
                <Button onClick={() => start.mutate()} disabled={start.isPending}>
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
