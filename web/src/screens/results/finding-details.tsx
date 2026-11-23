import type { AdvisoryRecord, FindingDetail } from "@patchit/core/api/finding-detail";
import { useState } from "react";
import { CodeBlock, Field, OutLink, UntrustedText } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { formatDateTime, plural } from "@/lib/format";
import { referenceLabel } from "@/lib/references";
import { ExplanationCard } from "@/screens/ai/explanation-card";
import { SheetSection } from "@/screens/results/sheet-section";

const SHOWN_REFERENCES = 5;

function Evidence({ f }: { f: FindingDetail }) {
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
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">
          <span className="font-medium">Rotate it first.</span> Revoke and replace it at the
          provider. Removing it from the code doesn't undo the leak.
        </p>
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

// Host and ID for each link, the full address on hover; the first few, then all on request
function References({ refs }: { refs: AdvisoryRecord["references"] }) {
  const [all, setAll] = useState(false);
  const unique = [...new Map(refs.map((r) => [r.url, r])).values()];
  const shown = all ? unique : unique.slice(0, SHOWN_REFERENCES);
  if (unique.length === 0) return null;
  return (
    <div className="grid justify-items-start gap-1">
      <ul className="flex flex-col gap-1 text-sm">
        {shown.map((r) => (
          <li key={r.url} className="[overflow-wrap:anywhere]">
            {r.url.startsWith("https://") ? (
              <OutLink href={r.url} title={r.url}>
                {referenceLabel(r.url)}
              </OutLink>
            ) : (
              <span className="text-muted-foreground" title={r.url}>
                {referenceLabel(r.url)} (not a secure link)
              </span>
            )}
          </li>
        ))}
      </ul>
      {unique.length > SHOWN_REFERENCES && (
        <Button variant="ghost" size="sm" className="-ml-2.5" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${unique.length}`}
        </Button>
      )}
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
          <UntrustedText text={a.summary} className="text-sm font-medium" codeSpans />
          <UntrustedText text={a.details} className="text-sm text-muted-foreground" codeSpans />
          <References refs={a.references} />
        </SheetSection>
      ))}

      {f.history.length > 1 && (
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
          <p className="text-[12.5px] text-foreground/75">
            Seen in {f.history.filter((h) => h.observed).length} of the last{" "}
            {plural(f.history.length, "scan")}, newest first.
          </p>
        </SheetSection>
      )}
    </>
  );
}
