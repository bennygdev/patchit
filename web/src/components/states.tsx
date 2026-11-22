import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { KeyRound, RotateCw, WifiOff } from "lucide-react";
import type { ApiFailure } from "@/api/client";
import { Blankslate, ErrorText } from "@/components/bits";
import { Button } from "@/components/ui/button";

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-md bg-muted", className)} />;
}

// A page's shape while it loads; the text is for screen readers
export function PageSkeleton({ what, rows = 3 }: { what: string; rows?: number }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">Loading {what}…</span>
      <Skeleton className="mb-3 h-7 w-48" />
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
        <Skeleton key={i} className="h-20 w-full rounded-xl" />
      ))}
    </div>
  );
}

export function LineSkeleton({ what }: { what: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-2 py-2">
      <span className="sr-only">Loading {what}…</span>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

function isServerTrouble(failure: ApiFailure): boolean {
  return failure.error.code === "unreachable" || failure.status >= 500;
}

// A failed read: the server's own words, a way to try again, and plain words for the rest
export function QueryFailure({
  failure,
  what,
  onRetry,
}: {
  failure: ApiFailure;
  what: string;
  onRetry?: () => void;
}) {
  const retry = onRetry && (
    <Button variant="outline" onClick={onRetry}>
      <RotateCw />
      Try again
    </Button>
  );
  if (failure.error.code === "not_built") {
    return (
      <Blankslate title="Not built yet">
        This build of patchit's server can't show {what} yet.
      </Blankslate>
    );
  }
  if (failure.error.code === "unreachable") {
    return (
      <Blankslate title={`Couldn't load ${what}`} action={retry}>
        {failure.error.message}
      </Blankslate>
    );
  }
  return (
    <div className="flex flex-col items-start gap-3">
      <ErrorText message={failure.error.message} />
      {isServerTrouble(failure) && retry}
    </div>
  );
}

// No session yet, or one from before a restart: both need the printed link (DESIGN.md §13.5)
export function NoSession() {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <KeyRound className="size-8 text-primary" />
      <h1 className="font-display text-xl font-[650] tracking-tight">
        Open the link patchit printed
      </h1>
      <p className="text-sm text-muted-foreground">
        patchit prints it when it starts, and a restart prints a new one.
      </p>
    </div>
  );
}

// Over every screen while the server doesn't answer; requests clear it once one gets through
export function OfflineBanner() {
  const queryClient = useQueryClient();
  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
    >
      <WifiOff className="size-4 shrink-0 text-warning" />
      <p className="min-w-0 flex-1">
        Can't reach patchit. If it stopped, start it again and open the new link it prints.
      </p>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void queryClient.refetchQueries({ type: "active" })}
      >
        Try again
      </Button>
    </div>
  );
}
