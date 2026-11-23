import type { FindingDetail } from "@patchit/core/api/finding-detail";
import type { Target } from "@patchit/core/api/findings";
import { ruleDocsUrl, sheetFix } from "@patchit/core/prompts/steps/workflow-rules";
import { RotateCw } from "lucide-react";
import type { Ref } from "react";
import { useStartScan } from "@/api/mutations-sources";
import { Failure, OutLink, UntrustedText } from "@/components/bits";
import { CodeSpans } from "@/components/code-spans";
import { Button } from "@/components/ui/button";
import { VersionStep } from "@/components/version-step";
import { plural } from "@/lib/format";
import { promptNote } from "@/lib/sheet-text";
import { go } from "@/lib/use-route";
import { UnitPrompt } from "@/screens/ai/fix-prompt";
import { SheetSection } from "@/screens/results/sheet-section";

const NOTE = "text-[12.5px] text-foreground/75";

const malCheckText = {
  passed: "Checked: the target has no malicious-package records.",
  skipped_offline: "Not checked against malicious-package records (offline).",
  failed: "The malicious-package check failed, so the target wasn't checked.",
} as const;

function TargetLine({ t }: { t: Target }) {
  switch (t.kind) {
    case "upgrade":
      return (
        <div className="grid gap-1.5">
          {t.to ? (
            <VersionStep name={t.name} from={t.from} to={t.to} className="text-[13px]" />
          ) : (
            <p className="text-[13px]">
              <span className="font-mono">
                {t.name} {t.from}
              </span>
              : no clean version yet
            </p>
          )}
          {t.major && <p className="text-[12.5px] font-medium">Major upgrade: may break.</p>}
          {t.stillAffectedBy.length > 0 && (
            <p className={NOTE}>
              Still affected after it by{" "}
              <span className="font-mono text-[11.5px]">{t.stillAffectedBy.join(", ")}</span>
            </p>
          )}
          {t.note && <UntrustedText text={t.note} className={NOTE} />}
          <p className={NOTE}>{malCheckText[t.malCheck]}</p>
          {t.fixedVersions.length > 0 && (
            <p className={NOTE}>
              Fixed versions:{" "}
              <span className="font-mono text-[11.5px] break-all">
                {t.fixedVersions.join(", ")}
              </span>
            </p>
          )}
        </div>
      );
    case "remove":
      return (
        <p className="text-[13px]">
          Remove <code className="font-mono">{t.name}</code>. patchit never suggests a replacement.
        </p>
      );
    case "pin":
      return (
        <p className="text-[13px] break-all">
          Pin{" "}
          <code className="font-mono">
            {t.action}@{t.ref}
          </code>{" "}
          to <code className="font-mono">{t.sha ?? "its commit SHA"}</code>
        </p>
      );
    case "rotate":
      return (
        <p className="text-[13px]">
          Rotate the secret at its provider, then remove it from the file.
        </p>
      );
    case "manual":
      return <UntrustedText text={t.note} className="text-[13px]" />;
  }
}

// A workflow finding's own step (DESIGN.md §9.6); the file's pins are its other targets
const ownRule = (f: FindingDetail) =>
  f.workflow && f.workflow.ruleId !== "unpinned-uses" ? f.workflow.ruleId : null;

function OwnFix({ f, ruleId }: { f: FindingDetail; ruleId: string }) {
  const fix = sheetFix(ruleId);
  const docs = "docsUrl" in f.evidence ? f.evidence.docsUrl : ruleDocsUrl(ruleId);
  return (
    <p className="text-[13px]">
      <span className="font-medium">This finding:</span>{" "}
      {fix !== null ? (
        <CodeSpans text={fix} />
      ) : (
        <>
          fix it as <OutLink href={docs}>zizmor's documentation</OutLink> describes.
        </>
      )}
    </p>
  );
}

// The unit's target (DESIGN.md §9.5), its prompt, and Rescan to verify
export function FixSection({
  f,
  repoId,
  headingRef,
}: {
  f: FindingDetail;
  repoId: string;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const verify = useStartScan();
  const rescan = () =>
    verify.mutate(
      { repoId, body: { history: false, trigger: "verify" } },
      { onSuccess: ({ scanId }) => go({ name: "scan", scanId }) },
    );

  if (f.unit.rank === null) {
    return (
      <SheetSection title="The fix" headingRef={headingRef}>
        <p className="text-muted-foreground">
          Prompts cover open findings only. This one is{" "}
          {f.triage === "ignored"
            ? "ignored"
            : f.triage === "suppressed"
              ? "suppressed in code"
              : "not in the latest scan"}
          .
        </p>
      </SheetSection>
    );
  }

  const others = f.unit.fingerprints.length - 1;
  const rule = ownRule(f);
  return (
    <>
      <SheetSection title="The fix patchit worked out" headingRef={headingRef}>
        <div className="grid gap-3 rounded-lg border px-3.5 py-3">
          {rule !== null && <OwnFix f={f} ruleId={rule} />}
          {rule !== null && f.unit.targets.length > 0 && (
            <p className="-mb-1.5 text-[12px] font-medium text-muted-foreground">
              Also in this file
            </p>
          )}
          {f.unit.targets.map((t) => (
            <TargetLine key={`${t.kind}-${JSON.stringify(t)}`} t={t} />
          ))}
        </div>
        <p className={NOTE}>
          {f.unit.title}: one prompt
          {others > 0 ? ` that also covers ${plural(others, "other finding")}` : ""}.
        </p>
      </SheetSection>
      <SheetSection title="Fix prompt for your coding agent">
        <UnitPrompt repoId={repoId} unitId={f.unit.unitId} note={promptNote(f.unit, f.kind)} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
          <Button variant="outline" onClick={rescan} disabled={verify.isPending}>
            <RotateCw />
            Rescan to verify
          </Button>
          <p className={NOTE}>
            After your agent's change. For GitHub repositories, push the change first.
          </p>
          {verify.error && <Failure failure={verify.error.failure} />}
        </div>
      </SheetSection>
    </>
  );
}
