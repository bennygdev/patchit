import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { dataOf, useApi } from "@/api/provider";
import { CodeBlock, Failure, Field, Loading, OutLink } from "@/components/bits";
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
  const api = useApi();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [showSystem, setShowSystem] = useState(false);
  const preview = useQuery({
    queryKey: ["preview", repoId, unitId],
    queryFn: () => api.previewAi({ repoId, unitId }),
    enabled: open,
  });
  const providers = useQuery({ queryKey: ["providers"], queryFn: () => api.listProviders() });
  const agree = useMutation({
    mutationFn: async () => {
      if (!preview.data?.ok) return null;
      const { provider, baseUrl, trainsOnInput } = preview.data.data;
      return api.grantConsent({ provider, baseUrl, trainsOnInput });
    },
    onSuccess: (result) => {
      if (result && !result.ok) return setFailure(result.failure);
      onOpenChange(false);
      onAgreed();
    },
  });
  const data = preview.data?.ok ? preview.data.data : null;
  const info = dataOf(providers.data)?.providers.find((p) => p.id === data?.provider);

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
        {!preview.data && <Loading what="the preview" />}
        {preview.data && !preview.data.ok && <Failure failure={preview.data.failure} />}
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
            {failure && <Failure failure={failure} />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button onClick={() => agree.mutate()} disabled={!data || agree.isPending}>
            Agree and send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
