import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { useGrantConsent } from "@/api/mutations-results";
import { usePreview, useProviders } from "@/api/queries";
import { CodeBlock, Failure, Field, OutLink } from "@/components/bits";
import { LineSkeleton, QueryFailure } from "@/components/states";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// DESIGN.md §10.6: before the first send, the exact payload, the terms and the training warning
export function ConsentDialog({
  repoId,
  unitId,
  open,
  onOpenChange,
  onAgreed,
}: {
  repoId: string;
  unitId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAgreed: () => void;
}) {
  const [showSystem, setShowSystem] = useState(false);
  const preview = usePreview(repoId, unitId, open);
  const providers = useProviders();
  const grant = useGrantConsent();
  const data = preview.data ?? null;
  const info = providers.data?.providers.find((p) => p.id === data?.provider);
  // The consent key is exactly what the preview showed (DESIGN.md §10.6)
  const agree = () => {
    if (!data) return;
    const { provider, baseUrl, trainsOnInput } = data;
    grant.mutate(
      { provider, baseUrl, trainsOnInput },
      {
        onSuccess: () => {
          onOpenChange(false);
          onAgreed();
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Check what will be sent{info ? ` to ${info.name}` : ""}</DialogTitle>
          <DialogDescription>
            patchit asks once per provider. This is the exact text for the first unit; the others
            are built the same way.
          </DialogDescription>
        </DialogHeader>
        {preview.isPending && <LineSkeleton what="the preview" />}
        {preview.isError && (
          <QueryFailure
            failure={preview.error.failure}
            what="the preview"
            onRetry={() => preview.refetch()}
          />
        )}
        {data && (
          <div className="flex min-w-0 flex-col gap-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Field label="Provider">{info?.name ?? data.provider}</Field>
              <Field label="Model">
                <span className="font-mono text-xs">{data.model}</span>
              </Field>
              <Field label="Sent to">
                <span className="font-mono text-xs break-all">{data.baseUrl}</span>
              </Field>
            </dl>
            {data.trainsOnInput ? (
              <div className="flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                <p>
                  This provider may train on what's sent, and people may read it. So patchit sends
                  only package names, versions and advisory text: no file paths, no code.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                This provider doesn't train on what's sent.
              </p>
            )}
            <div className="rounded-lg bg-muted/50 p-3 text-sm">
              <p>{data.notice}</p>
              {info?.termsUrl && (
                <p className="mt-1">
                  <OutLink href={info.termsUrl}>{info.name}'s data terms</OutLink>
                </p>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">
                What's sent ({data.chars.toLocaleString("en-GB")} characters)
              </p>
              <CodeBlock text={data.payload} label="The payload, exactly as sent" />
            </div>
            <div>
              <Button variant="ghost" size="sm" onClick={() => setShowSystem((s) => !s)}>
                {showSystem ? "Hide" : "Show"} the instructions sent with it
              </Button>
              {showSystem && <CodeBlock text={data.system} label="The system prompt" />}
            </div>
            {grant.error && <Failure failure={grant.error.failure} />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button onClick={agree} disabled={!data || grant.isPending}>
            Agree and send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
