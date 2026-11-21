import type { FindingDetail, Target } from "@patchit/core/api/findings";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Download, RotateCw } from "lucide-react";
import { useState } from "react";
import type { ApiFailure } from "@/api/client";
import { useApi } from "@/api/provider";
import { CodeBlock, CopyButton, Failure, Loading } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { go } from "@/lib/use-route";

// DESIGN.md §9.10, word for word, beside every prompt
export const PROMPT_CAVEAT =
  "Review the change and run your tests. Check that any new dependency name is exactly right: AI agents can suggest packages that don't exist, or look-alikes.";

function TargetLine({ t }: { t: Target }) {
  switch (t.kind) {
    case "upgrade":
      return (
        <div className="text-sm">
          <p>
            Upgrade <code className="font-mono">{t.name}</code> from{" "}
            <code className="font-mono">{t.from}</code> to{" "}
            <code className="font-mono font-medium">{t.to ?? "no clean version yet"}</code>
          </p>
          {t.major && (
            <p className="mt-1 flex items-center gap-1.5 text-warning">
              <AlertTriangle className="size-4" />
              Major upgrade: may break.
            </p>
          )}
          {t.note && <p className="mt-1 text-muted-foreground">{t.note}</p>}
          <p className="mt-1 text-xs text-muted-foreground">
            {t.malCheck === "passed" && "Checked: the target has no malicious-package records."}
            {t.malCheck === "skipped_offline" &&
              "Not checked against malicious-package records (offline)."}
            {t.malCheck === "failed" &&
              "The malicious-package check failed, so the target wasn't checked."}
          </p>
        </div>
      );
    case "remove":
      return (
        <p className="text-sm">
          Remove <code className="font-mono">{t.name}</code>. patchit never suggests a replacement.
        </p>
      );
    case "pin":
      return (
        <p className="text-sm break-all">
          Pin{" "}
          <code className="font-mono">
            {t.action}@{t.ref}
          </code>{" "}
          to <code className="font-mono">{t.sha ?? "its commit SHA"}</code>
        </p>
      );
    case "rotate":
      return (
        <p className="text-sm">Rotate the secret at its provider, then remove it from the file.</p>
      );
    case "manual":
      return <p className="text-sm">{t.note}</p>;
  }
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// Finding detail, Fix tab: the unit's target, its prompt, and Rescan to verify
export function FixTab({ f, repoId }: { f: FindingDetail; repoId: string }) {
  const api = useApi();
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const open = f.unit.rank !== null;
  const prompt = useQuery({
    queryKey: ["prompt", repoId, f.unit.unitId],
    queryFn: () => api.getPrompt(repoId, f.unit.unitId),
    enabled: open,
  });
  const verify = useMutation({
    mutationFn: () => api.startScan(repoId, { history: false, trigger: "verify" }),
    onSuccess: (result) => {
      if (!result.ok) return setFailure(result.failure);
      go({ name: "scan", scanId: result.data.scanId });
    },
  });

  if (!open) {
    return (
      <p className="text-sm text-muted-foreground">
        Prompts cover open findings only. This one is{" "}
        {f.triage === "ignored"
          ? "ignored"
          : f.triage === "suppressed"
            ? "suppressed in code"
            : "not in the latest scan"}
        .
      </p>
    );
  }

  const others = f.unit.fingerprints.length - 1;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h3 className="text-sm font-medium">{f.unit.title}</h3>
        <p className="text-sm text-muted-foreground">
          One prompt for this unit of fix
          {others > 0 ? `: it also covers ${plural(others, "other finding")}` : ""}.
        </p>
      </div>
      <div className="flex flex-col gap-2 rounded-lg border p-3">
        <h3 className="text-xs font-medium text-muted-foreground">Target, worked out by patchit</h3>
        {f.unit.targets.map((t) => (
          <TargetLine key={`${t.kind}-${JSON.stringify(t)}`} t={t} />
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">Fix prompt for your coding agent</h3>
        {!prompt.data && <Loading what="the prompt" />}
        {prompt.data && !prompt.data.ok && <Failure failure={prompt.data.failure} />}
        {prompt.data?.ok && (
          <>
            <div className="flex flex-wrap gap-2">
              <CopyButton text={prompt.data.data.markdown} label="Copy prompt" variant="default" />
              <Button
                variant="outline"
                onClick={() => {
                  if (prompt.data?.ok)
                    download(`patchit-fix-${f.unit.unitId}.md`, prompt.data.data.markdown);
                }}
              >
                <Download />
                Download
              </Button>
            </div>
            <p className="flex gap-2 rounded-lg bg-warning/10 p-3 text-sm">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
              {PROMPT_CAVEAT}
            </p>
            <CodeBlock text={prompt.data.data.markdown} label="The fix prompt" />
          </>
        )}
      </div>
      <div className="flex flex-col items-start gap-1">
        <Button variant="outline" onClick={() => verify.mutate()} disabled={verify.isPending}>
          <RotateCw />
          Rescan to verify
        </Button>
        <p className="text-xs text-muted-foreground">
          After your agent's change. For GitHub repositories, push the change first.
        </p>
        {failure && <Failure failure={failure} />}
      </div>
    </div>
  );
}
