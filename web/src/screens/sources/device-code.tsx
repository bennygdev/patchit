import type { DeviceFlowStart, DeviceFlowStatus } from "@patchit/core/api/github";
import { useQuery } from "@tanstack/react-query";
import { Ban, Clock, ExternalLink, Loader2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useApi } from "@/api/provider";
import { CopyButton } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { countdown } from "@/lib/format";

const POLL_MS = 2000;

const ended: Record<
  Exclude<DeviceFlowStatus["state"], "pending" | "connected">,
  { icon: typeof Clock; title: string; text: string }
> = {
  expired: {
    icon: Clock,
    title: "The code expired",
    text: "Codes last 15 minutes. Get a new one and enter it on GitHub.",
  },
  cancelled: {
    icon: Ban,
    title: "Cancelled",
    text: "This sign-in was cancelled here. Nothing was connected.",
  },
  denied: {
    icon: XCircle,
    title: "Cancelled on GitHub",
    text: "GitHub says the request was turned down on its page. Nothing was connected.",
  },
  failed: {
    icon: XCircle,
    title: "GitHub couldn't finish the sign-in",
    text: "Try again in a moment.",
  },
};

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

// Screen 2: the one-time code, a 15-minute countdown, and every way the flow can end
export function DeviceCode({
  flow,
  onCancel,
  onRestart,
  onConnected,
}: {
  flow: DeviceFlowStart;
  onCancel: () => void;
  onRestart: () => void;
  onConnected: () => void;
}) {
  const api = useApi();
  const status = useQuery({
    queryKey: ["device", flow.flowId],
    queryFn: () => api.getDeviceFlow(flow.flowId),
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.ok && data.data.state !== "pending" ? false : POLL_MS;
    },
  });
  const state = status.data?.ok ? status.data.data : null;
  const pending = !state || state.state === "pending";
  const now = useNow(pending);
  const left = new Date(flow.expiresAt).getTime() - now;

  useEffect(() => {
    if (state?.state === "connected") onConnected();
  }, [state?.state, onConnected]);

  if (state && state.state !== "pending" && state.state !== "connected") {
    const { icon: Icon, title, text } = ended[state.state];
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="flex items-center gap-2 font-medium">
          <Icon className="size-5 text-muted-foreground" />
          {title}
        </p>
        <p className="text-sm text-muted-foreground">{state.error?.message ?? text}</p>
        <Button onClick={onRestart}>Get a new code</Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <ol className="flex flex-col gap-1 text-sm text-muted-foreground">
        <li>1. Copy this one-time code.</li>
        <li>2. Open github.com/login/device and enter it.</li>
        <li>3. Come back here; patchit notices by itself.</li>
      </ol>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <output
          aria-label="One-time code"
          className="rounded-lg border bg-muted/50 px-4 py-2 font-mono text-3xl font-semibold tracking-[0.2em] select-all sm:text-4xl"
        >
          {flow.userCode}
        </output>
        <CopyButton text={flow.userCode} label="Copy code" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          nativeButton={false}
          render={<a href={flow.verificationUri} target="_blank" rel="noreferrer noopener" />}
        >
          Open github.com/login/device
          <ExternalLink />
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <Loader2 className="size-4 animate-spin" />
        Waiting for you to enter the code… {countdown(left)} left
      </p>
    </div>
  );
}
