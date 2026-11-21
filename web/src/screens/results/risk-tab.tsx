import type { FindingDetail } from "@patchit/core/api/findings";
import { useState } from "react";
import { CodeBlock, Field, OutLink, UntrustedText } from "@/components/bits";
import { Epss, KevBadge, Severity, tierText } from "@/components/signals";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { formatDate, formatDateTime, plural } from "@/lib/format";
import { ExplanationCard } from "@/screens/ai/explanation-card";

const trackedText = {
  tracked: "In a file git tracks: anyone with a copy of the repository has it.",
  history: "Only in past commits: still in every clone.",
  untracked: "In a file git doesn't track.",
  unknown: "patchit couldn't tell whether git tracks this file, so it ranks it as tracked.",
} as const;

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
            <Field label="Fixed in">
              {pkg.fixedVersions.length > 0 ? (
                <span className="font-mono text-xs">{pkg.fixedVersions.join(", ")}</span>
              ) : (
                "No fixed version yet"
              )}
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
        <Field label="Match (the secret itself is never stored)">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
            {evidence.redactedMatch}
          </code>
        </Field>
        {f.secret && (
          <p className="text-sm text-muted-foreground">{trackedText[f.secret.tracked]}</p>
        )}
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

// Finding detail, Risk tab: why it ranks where it does, the evidence, the advisory, the AI's view
export function RiskTab({
  f,
  repoId,
  sinceLabel,
}: {
  f: FindingDetail;
  repoId: string;
  sinceLabel: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-3">
        <Field label="Tier">{tierText[f.tier]}</Field>
        <Field label="Severity">
          <Severity severity={f.severity} />
        </Field>
        <Field label="Known exploited">
          {f.kev ? <KevBadge kev={f.kev} /> : "Not in CISA KEV"}
        </Field>
        <Field label="EPSS">{f.epss ? <Epss epss={f.epss} /> : "Not available"}</Field>
        <Field label="First seen">{formatDate(f.firstSeenAt)}</Field>
        <Field label="Last seen">{formatDateTime(f.lastSeenAt)}</Field>
      </dl>

      {f.rank !== null && (
        <div>
          <h3 className="text-sm font-medium">Why rank {f.rank}</h3>
          <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
            {f.why.map((r) => (
              <li key={r.signal}>{r.text}</li>
            ))}
          </ul>
          {f.rankChange && <p className="mt-1 text-sm text-primary">{f.rankChange.text}</p>}
          {f.newSinceBaseline && (
            <p className="mt-1 text-sm text-muted-foreground">New {sinceLabel}.</p>
          )}
        </div>
      )}

      <div>
        <h3 className="mb-2 text-sm font-medium">Evidence</h3>
        <Evidence f={f} />
      </div>

      {f.excerpt && (
        <div>
          <h3 className="mb-2 text-sm font-medium">
            {f.excerpt.path}, lines {f.excerpt.startLine} to {f.excerpt.endLine} (redacted)
          </h3>
          <CodeBlock text={f.excerpt.text} label="Code around the finding" />
        </div>
      )}

      {f.unit.rank !== null && (
        <ExplanationCard repoId={repoId} unit={f.unit} explanation={f.explanation} finding={f} />
      )}

      {f.advisories.map((a) => (
        <section key={a.id} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            Advisory <span className="font-mono">{a.id}</span>
            {a.aliases.length > 0 && (
              <span className="text-muted-foreground"> · {a.aliases.join(", ")}</span>
            )}
          </h3>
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
        </section>
      ))}

      {f.history.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-medium">Seen in scans</h3>
          <ul className="flex flex-wrap gap-1" aria-label="Scan history, newest first">
            {f.history.map((h) => (
              <li
                key={h.scanId}
                title={`${formatDateTime(h.at)}: ${h.observed ? "seen" : "not seen"}`}
                className={
                  h.observed ? "size-3 rounded-sm bg-primary" : "size-3 rounded-sm bg-muted"
                }
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
