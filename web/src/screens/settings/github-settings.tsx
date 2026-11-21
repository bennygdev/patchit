import { CheckCircle2 } from "lucide-react";
import { useDisconnectGithub } from "@/api/mutations-sources";
import { useGithub } from "@/api/queries";
import { Failure, OutLink, Section } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { go } from "@/lib/use-route";

// DESIGN.md §11.4: who is connected and how; Disconnect deletes the token here only
export function GithubSettings() {
  const query = useGithub();
  const disconnect = useDisconnectGithub();
  if (query.isError) {
    return (
      <Section id="github" title="GitHub">
        <QueryFailure
          failure={query.error.failure}
          what="the GitHub connection"
          onRetry={() => query.refetch()}
        />
      </Section>
    );
  }
  if (query.isPending) {
    return (
      <Section id="github" title="GitHub">
        <LineSkeleton what="the GitHub connection" />
      </Section>
    );
  }
  const github = query.data;
  return (
    <Section id="github" title="GitHub">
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
    </Section>
  );
}
