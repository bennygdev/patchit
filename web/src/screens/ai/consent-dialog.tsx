import { AlertTriangle } from "lucide-react";
import { Fragment, useRef } from "react";
import { useGrantConsent } from "@/api/mutations-results";
import { usePreview, useProviders } from "@/api/queries";
import { Failure, Field, OutLink, UntrustedText } from "@/components/bits";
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
import { urlParts } from "@/lib/url-breaks";
import { SentText } from "@/screens/ai/sent-text";

// DESIGN.md §10.6: before the first send, the exact payload, the terms and the training warning
export function ConsentDialog({
  repoId,
  unitId,
  purpose,
  open,
  onOpenChange,
  onAgreed,
}: {
  repoId: string;
  unitId: string;
  // The automatic pass shows its first unit; a manual Explain shows the unit it sends
  purpose: "pass" | "explain";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAgreed: () => void;
}) {
  // Focus starts on the title, so the dialog opens at the top while the preview loads below it
  const titleRef = useRef<HTMLHeadingElement>(null);
  const preview = usePreview(repoId, unitId, open);
  const providers = useProviders();
  const grant = useGrantConsent();
  const data = preview.data ?? null;
  const info = providers.data?.providers.find((p) => p.id === data?.provider);
  // The consent key is exactly what the preview showed; a refetch must finish first
  const agree = () => {
    if (!data || preview.isFetching) return;
    const { provider, baseUrl, trainsOnInput } = data;
    grant.mutate(
      { provider, baseUrl, trainsOnInput },
      {
        onSuccess: () => {
          onOpenChange(false);
          onAgreed();
        },
        onError: (error) => {
          if (error.failure.error.code === "consent_mismatch") void preview.refetch();
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" initialFocus={titleRef}>
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="pr-8 outline-none">
            Check what will be sent{info ? ` to ${info.name}` : ""}
          </DialogTitle>
          <DialogDescription>
            {purpose === "pass"
              ? "patchit asks once per provider. This is the exact text for the first unit; the others are built the same way."
              : "patchit asks once per provider. This is the exact text it will send for this unit."}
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
                <span className="font-mono text-xs wrap-anywhere">{data.model}</span>
              </Field>
              <Field label="Trains on it">{data.trainsOnInput ? "May do" : "No"}</Field>
              {/* A row of its own, wrapping at the URL's slashes and dots before anywhere else */}
              <Field label="Sent to" className="col-span-full">
                <span className="font-mono text-xs wrap-anywhere">
                  {urlParts(data.baseUrl).map((part, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string
                    <Fragment key={i}>
                      {i > 0 && <wbr />}
                      {part}
                    </Fragment>
                  ))}
                </span>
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
              <UntrustedText text={data.notice} />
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
              <SentText text={data.payload} label="The payload, exactly as sent" />
            </div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">The instructions sent with it</p>
              <SentText text={data.system} label="The system prompt" />
            </div>
            {grant.error && <Failure failure={grant.error.failure} />}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={agree} disabled={!data || preview.isFetching || grant.isPending}>
            Agree and send
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
