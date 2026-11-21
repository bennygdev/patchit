import type { FindingDetail, Target } from "@patchit/core/api/findings";
import { AlertTriangle, RotateCw } from "lucide-react";
import { useStartScan } from "@/api/mutations-sources";
import { Failure, UntrustedText } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { plural } from "@/lib/format";
import { go } from "@/lib/use-route";
import { UnitPrompt } from "@/screens/ai/fix-prompt";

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
          {t.stillAffectedBy.length > 0 && (
            <p className="mt-1 text-muted-foreground">
              Still affected after it by{" "}
              <span className="font-mono">{t.stillAffectedBy.join(", ")}</span>
            </p>
          )}
          {t.fixedVersions.length > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              Fixed versions: <span className="font-mono">{t.fixedVersions.join(", ")}</span>
            </p>
          )}
          {t.note && <UntrustedText text={t.note} className="mt-1 text-muted-foreground" />}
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
      return <UntrustedText text={t.note} className="text-sm" />;
  }
}

// Finding detail, Fix tab: the unit's target, its prompt, and Rescan to verify
export function FixTab({ f, repoId }: { f: FindingDetail; repoId: string }) {
  const open = f.unit.rank !== null;
  const verify = useStartScan();
  const rescan = () =>
    verify.mutate(
      { repoId, body: { history: false, trigger: "verify" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );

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
        <UnitPrompt repoId={repoId} unitId={f.unit.unitId} />
      </div>
      <div className="flex flex-col items-start gap-1">
        <Button variant="outline" onClick={rescan} disabled={verify.isPending}>
          <RotateCw />
          Rescan to verify
        </Button>
        <p className="text-xs text-muted-foreground">
          After your agent's change. For GitHub repositories, push the change first.
        </p>
        {verify.error && <Failure failure={verify.error.failure} />}
      </div>
    </div>
  );
}
