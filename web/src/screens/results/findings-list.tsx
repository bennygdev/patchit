import type { FindingView } from "@patchit/core/api/findings";
import type { Group } from "@/lib/findings";
import { fixTargetOf } from "@/lib/fix-targets";
import { plural } from "@/lib/format";
import { FindingTag } from "@/screens/results/finding-tag";

// The shown findings, in their groups (one untitled group when ranked), each as a triage tag
export function FindingsList({
  groups,
  repoId,
  targets,
  firstScan,
  onToggleDone,
  busyFingerprint,
  onFix,
}: {
  groups: Group[];
  repoId: string;
  targets: Map<string, string>;
  firstScan: boolean;
  onToggleDone: (f: FindingView) => void;
  busyFingerprint: string | null;
  onFix: (fingerprint: string) => void;
}) {
  return (
    <div className="grid gap-6">
      {groups.map((g) => (
        <section key={g.key} className="grid gap-3" aria-label={g.title || undefined}>
          {g.title && (
            <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm">
              <span className="font-medium">{g.title}</span>
              <span className="text-muted-foreground">
                {plural(g.findings.length, "finding")}
                {g.unit?.rank ? `, best rank ${g.unit.rank}` : ""}
              </span>
            </h2>
          )}
          <ul className="grid gap-3">
            {g.findings.map((f) => (
              <FindingTag
                key={f.fingerprint}
                f={f}
                repoId={repoId}
                fixTo={fixTargetOf(targets, f)}
                firstScan={firstScan}
                onMarkDone={f.rank !== null ? () => onToggleDone(f) : undefined}
                onUnmark={f.done ? () => onToggleDone(f) : undefined}
                busy={busyFingerprint === f.fingerprint}
                onFix={f.rank !== null ? () => onFix(f.fingerprint) : undefined}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
