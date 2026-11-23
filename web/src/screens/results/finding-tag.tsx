import type { FindingView } from "@patchit/core/api/findings";
import type { DoneView } from "@patchit/core/api/triage";
import { MovedNote } from "@/components/moved-note";
import { TriageTag } from "@/components/triage-tag";
import { VersionStep } from "@/components/version-step";
import { formatDate } from "@/lib/format";
import { href } from "@/lib/nav";
import { reasonText } from "@/screens/results/ignore-form";

const reopenText = {
  seen_again: "Reopened: seen again.",
  ignore_expired: "Reopened: its ignore expired.",
  fix_available: "Reopened: a fix is out.",
  tier_rose: "Reopened: its risk rose.",
} as const;

const trackedText = {
  tracked: "Tracked in git",
  history: "Only in past commits",
  untracked: "Not tracked",
  unknown: "Tracking unknown",
} as const;

const doneText = {
  waiting: "Marked done. The next scan checks it.",
  still_found: "Still found in the last scan. Check the fix, or unmark it.",
} as const;

const where = (f: FindingView) =>
  f.location.line ? `${f.location.path}:${f.location.line}` : f.location.path;

function Ids({ f, fixTo }: { f: FindingView; fixTo: string | null }) {
  const mono = "font-mono text-[11.5px] break-all";
  const pkg = f.package;
  return (
    <>
      {pkg &&
        (fixTo && !pkg.malicious ? (
          <VersionStep name={pkg.name} from={pkg.version} to={fixTo} className={mono} />
        ) : (
          <span className={mono}>
            {pkg.name} {pkg.version}
          </span>
        ))}
      {f.kind === "secret" ? (
        <>
          <span className={mono}>{where(f)}</span>
          {f.secret && <span className="text-[13px]">{trackedText[f.secret.tracked]}</span>}
        </>
      ) : (
        <>
          <span className={mono}>{f.ids[0]}</span>
          <span className={`${mono} max-md:hidden`}>{where(f)}</span>
        </>
      )}
    </>
  );
}

// Why a secret ranks high, as advice: rotate it before removing it
function secretLine(f: FindingView): string {
  return f.secret?.tracked === "history" || f.secret?.tracked === "untracked"
    ? "Only in past commits, but still in every clone: rotate it first."
    : "Committed, so it's in every clone: rotate it first, then remove it.";
}

// One plain line: a done mark or a state the user set or should know comes first
function statusText(f: FindingView): string | null {
  const done = f.done;
  if (done) return doneText[done.state];
  if (f.lifecycle === "resolved") return "Marked resolved. It reopens if a scan sees it again.";
  if (f.lifecycle === "not_observed") return "Not seen in the latest scan.";
  if (f.suppressedInCode) return `Suppressed in code by ${f.suppressedInCode.marker}.`;
  if (f.ignore?.active) {
    const until =
      f.ignore.expiry.kind === "date"
        ? `, until ${formatDate(f.ignore.expiry.date)}`
        : f.ignore.expiry.kind === "fix_available"
          ? ", until a fix is available"
          : "";
    return `Ignored: ${reasonText[f.ignore.reason].toLowerCase()}${until}.`;
  }
  if (f.aiSuggestion) return "Provisionally ignored: the AI thinks it's a false positive.";
  if (f.notCheckedInLatest) return "Not checked in the latest scan.";
  return null;
}

function Line({ f }: { f: FindingView }) {
  const status = statusText(f);
  if (status) return <p className="text-[13px]">{status}</p>;
  if (f.rankChange) return <MovedNote change={f.rankChange} tier={f.tier} />;
  if (f.lifecycle === "reopened" && f.reopenReason) {
    return <p className="text-[13px]">{reopenText[f.reopenReason]}</p>;
  }
  const reason =
    f.tier === "leaked_secret" ? secretLine(f) : f.why.find((r) => r.signal === "tier")?.text;
  return reason ? <p className="text-[13px] max-md:hidden">{reason}</p> : null;
}

const doneLabel = (done: DoneView | null) =>
  done === null
    ? ""
    : done.state === "waiting"
      ? `Marked done on ${formatDate(done.markedAt)}. The next scan checks it.`
      : `Marked done on ${formatDate(done.markedAt)}, but the last scan still found it.`;

export function FindingTag({
  f,
  repoId,
  fixTo,
  firstScan,
  onMarkDone,
  onUnmark,
  onFix,
  busy,
}: {
  f: FindingView;
  repoId: string;
  fixTo: string | null;
  firstScan: boolean;
  onMarkDone?: () => void;
  onUnmark?: () => void;
  onFix?: () => void;
  busy?: boolean;
}) {
  // DESIGN.md §3.8: "New" is new since the last scan, and a first scan has no last scan
  const pill = f.newSinceLast && !firstScan ? "New" : null;
  return (
    <TriageTag
      f={f}
      href={href({ name: "findings", repoId, fingerprint: f.fingerprint })}
      pill={pill}
      ids={<Ids f={f} fixTo={fixTo} />}
      line={<Line f={f} />}
      done={f.done}
      doneLabel={doneLabel(f.done)}
      onMarkDone={onMarkDone}
      onUnmark={onUnmark}
      onFix={onFix}
      busy={busy}
    />
  );
}
