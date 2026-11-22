import type { FindingDetail } from "@patchit/core/api/findings";
import { useState } from "react";
import { CodeBlock, Field, OutLink, UntrustedText } from "@/components/bits";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatDateTime, plural } from "@/lib/format";
import { ExplanationCard } from "@/screens/ai/explanation-card";
import { SheetSection } from "@/screens/results/sheet-section";

function Evidence({ f }: { f: FindingDetail }) {
  const [rotated, setRotated] = useState(false);
  const { evidence } = f;
  if ("lockfiles" in evidence) {
    const pkg = f.package;
    return (
      <dl className="grid grid-cols-2 gap-3">
        <Field label="Found in">
          <span className="font-mono text-xs">{evidence.lockfiles.join(", ")}</span>
        </Field>
        {pkg && (
          <>
            <Field label="Package">
              <span className="font-mono text-xs">
                {pkg.ecosystem} · {pkg.name} {pkg.version}
              </span>
            </Field>
            <Field label="Malicious">
              {pkg.malicious ? "Yes: remove it, don't upgrade" : "No malicious-package record"}
            </Field>
          </>
        )}
      </dl>
    );
  }
  if ("redactedMatch" in evidence) {
    return (
      <div className="flex flex-col gap-3">
        {f.secret && (
          <p className="text-sm text-muted-foreground">
            Rule <span className="font-mono">{f.secret.ruleId}</span>: {f.secret.description}
          </p>
        )}
        <Field label="Match (the secret itself is never stored)">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
            {evidence.redactedMatch}
          </code>
        </Field>
        {f.secret && f.secret.commits.length > 0 && (
          <Field label={`In ${plural(f.secret.commits.length, "past commit")}`}>
            <span className="font-mono text-xs break-all">
              {f.secret.commits.map((c) => c.slice(0, 12)).join(", ")}
            </span>
          </Field>
        )}
        <Label className="flex items-start gap-2 rounded-lg border p-3 font-normal">
          <Checkbox checked={rotated} onCheckedChange={(c) => setRotated(c === true)} />
          <span>
            <span className="font-medium">Rotated?</span> Revoke and replace it at the provider
            first. Removing it from the code doesn't undo the leak.
          </span>
        </Label>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {f.workflow && (
        <p className="text-sm text-muted-foreground">
          Rule <span className="font-mono">{f.workflow.ruleId}</span>, zizmor's confidence{" "}
          {f.workflow.confidence}
        </p>
      )}
      {evidence.locations.map((l) => (
        <div key={`${l.path}:${l.line}:${l.endLine}`} className="text-sm">
          <span className="font-mono text-xs">
            {l.path}
            {l.line ? `:${l.line}` : ""}
          </span>
          {l.annotation && <UntrustedText text={l.annotation} className="text-muted-foreground" />}
        </div>
      ))}
      <OutLink href={evidence.docsUrl}>What zizmor says about this rule</OutLink>
    </div>
  );
}

// The rest of the finding sheet: the AI's view, the evidence, the code, advisories and history
export function FindingDetails({ f, repoId }: { f: FindingDetail; repoId: string }) {
  return (
    <>
      {f.unit.rank !== null && (
        <div className="px-4 pt-5 md:px-[18px]">
          <ExplanationCard repoId={repoId} unit={f.unit} explanation={f.explanation} finding={f} />
        </div>
      )}

      <SheetSection title="Evidence">
        <Evidence f={f} />
      </SheetSection>

      {f.excerpt && (
        <SheetSection
          title={`${f.excerpt.path}, lines ${f.excerpt.startLine} to ${f.excerpt.endLine} (redacted)`}
        >
          <CodeBlock text={f.excerpt.text} label="Code around the finding" />
        </SheetSection>
      )}

      {f.advisories.map((a) => (
        <SheetSection
          key={a.id}
          title={
            <>
              Advisory <span className="font-mono">{a.id}</span>
              {a.aliases.length > 0 && <span> · {a.aliases.join(", ")}</span>}
            </>
          }
        >
          <UntrustedText text={a.summary} className="text-sm font-medium" />
          <UntrustedText text={a.details} className="text-sm text-muted-foreground" />
          <ul className="flex flex-col gap-1 text-sm">
            {[...new Map(a.references.map((r) => [r.url, r])).values()].map((r) => (
              <li key={r.url} className="break-all">
                {r.url.startsWith("https://") ? (
                  <OutLink href={r.url}>{r.url}</OutLink>
                ) : (
                  <span className="text-muted-foreground">{r.url} (not a secure link)</span>
                )}
              </li>
            ))}
          </ul>
        </SheetSection>
      ))}

      {f.history.length > 0 && (
        <SheetSection title="Seen in scans">
          <ul className="flex flex-wrap gap-1" aria-label="Scan history, newest first">
            {f.history.map((h) => (
              <li
                key={h.scanId}
                title={`${formatDateTime(h.at)}: ${h.observed ? "seen" : "not seen"}`}
                className={
                  h.observed ? "size-3 rounded-sm bg-foreground/70" : "size-3 rounded-sm bg-muted"
                }
              />
            ))}
          </ul>
        </SheetSection>
      )}
    </>
  );
}
