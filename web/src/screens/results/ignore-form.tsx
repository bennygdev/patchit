import {
  createIgnoresRequest,
  type IgnoreReason,
  type VexJustification,
  vexJustification,
} from "@patchit/core/api/findings";
import { useId, useState } from "react";
import { useCreateIgnores } from "@/api/mutations-results";
import { ErrorText, Failure } from "@/components/bits";
import { Choice } from "@/components/choice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { plural } from "@/lib/format";
import { expiryDateProblem, tomorrowUtc, withoutProblems } from "@/screens/results/ignore-rules";

export const reasonText: Record<IgnoreReason, string> = {
  not_affected: "Not affected",
  false_positive: "False positive",
  tolerable_risk: "Tolerable risk",
  fix_started: "Fix started",
  no_time: "No time",
};

export const justificationText: Record<VexJustification, string> = {
  component_not_present: "The vulnerable component isn't present",
  vulnerable_code_not_present: "The vulnerable code isn't present",
  vulnerable_code_not_in_execute_path: "The vulnerable code never runs",
  vulnerable_code_cannot_be_controlled_by_adversary: "An attacker can't reach the vulnerable code",
  inline_mitigations_already_exist: "Mitigations are already in place",
};

type ExpiryKind = "none" | "date" | "fix_available";

const reasons: IgnoreReason[] = [
  "not_affected",
  "false_positive",
  "tolerable_risk",
  "fix_started",
  "no_time",
];
const expiries: ExpiryKind[] = ["none", "date", "fix_available"];
const justifications = Object.entries(justificationText).flatMap(([value, label]) => {
  const parsed = vexJustification.safeParse(value);
  return parsed.success ? [{ value: parsed.data, label }] : [];
});

// Ignore with a reason (DESIGN.md §3.9); the shared schema checks it before anything is sent
export function IgnoreForm({
  repoId,
  fingerprints,
  allowFixAvailable,
  fromAiSuggestion = false,
  initialComment = "",
  onDone,
  onCancel,
}: {
  repoId: string;
  fingerprints: string[];
  allowFixAvailable: boolean;
  fromAiSuggestion?: boolean;
  initialComment?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [reason, setReason] = useState<IgnoreReason>(
    fromAiSuggestion ? "false_positive" : "tolerable_risk",
  );
  const [justification, setJustification] = useState<VexJustification | null>(null);
  const [comment, setComment] = useState(initialComment);
  const [expiry, setExpiry] = useState<ExpiryKind>("none");
  const [date, setDate] = useState("");
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const needsComment = reason === "not_affected" || reason === "false_positive";
  const clear = (...fields: string[]) => setProblems((p) => withoutProblems(p, fields));

  const save = useCreateIgnores();

  const submit = () => {
    const dateProblem = expiry === "date" ? expiryDateProblem(date, new Date()) : null;
    const parsed = createIgnoresRequest.safeParse({
      fingerprints,
      reason,
      justification: reason === "not_affected" ? justification : null,
      comment: comment.trim() === "" ? null : comment,
      expiry:
        expiry === "date"
          ? { kind: "date", date }
          : expiry === "fix_available"
            ? { kind: "fix_available" }
            : { kind: "none" },
      fromAiSuggestion,
    });
    if (!parsed.success || dateProblem) {
      const next: Record<string, string> = dateProblem ? { expiry: dateProblem } : {};
      for (const issue of parsed.success ? [] : parsed.error.issues) {
        const field = String(issue.path[0] ?? "form");
        next[field] =
          field === "comment"
            ? "Say why, in a sentence or two."
            : field === "justification"
              ? "Pick why it doesn't affect you."
              : field === "expiry"
                ? (dateProblem ?? "Pick a date.")
                : "Check this field.";
      }
      setProblems(next);
      return;
    }
    setProblems({});
    save.mutate({ repoId, body: parsed.data }, { onSuccess: onDone });
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Reason</legend>
        <RadioGroup
          value={reason}
          onValueChange={(v) => {
            setReason(reasons.find((r) => r === v) ?? reason);
            clear("comment", "justification");
          }}
        >
          {reasons.map((r) => (
            <label
              key={r}
              className="flex min-h-9 items-center gap-2 text-sm"
              htmlFor={`${id}-${r}`}
            >
              <RadioGroupItem id={`${id}-${r}`} value={r} />
              {reasonText[r]}
            </label>
          ))}
        </RadioGroup>
      </fieldset>

      {reason === "not_affected" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-just`}>Why it doesn't affect you (OpenVEX)</Label>
          <Choice
            id={`${id}-just`}
            label="Justification"
            value={justification}
            placeholder="Choose one"
            options={justifications}
            onChange={(value) => {
              setJustification(value);
              clear("justification");
            }}
          />
          {problems.justification && <ErrorText message={problems.justification} />}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-comment`}>
          Comment {needsComment ? "(required)" : "(optional)"}
        </Label>
        <Textarea
          id={`${id}-comment`}
          value={comment}
          onChange={(e) => {
            setComment(e.target.value);
            clear("comment");
          }}
          maxLength={2000}
          rows={3}
          aria-invalid={Boolean(problems.comment)}
        />
        {fromAiSuggestion && (
          <p className="text-xs text-muted-foreground">
            Filled in from the AI's reason. Check it says what you mean.
          </p>
        )}
        {problems.comment && <ErrorText message={problems.comment} />}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Until</legend>
        <RadioGroup
          value={expiry}
          onValueChange={(v) => {
            setExpiry(expiries.find((x) => x === v) ?? expiry);
            clear("expiry");
          }}
        >
          <label className="flex min-h-9 items-center gap-2 text-sm" htmlFor={`${id}-none`}>
            <RadioGroupItem id={`${id}-none`} value="none" />
            No end date
          </label>
          <label
            className="flex min-h-9 flex-wrap items-center gap-2 text-sm"
            htmlFor={`${id}-date`}
          >
            <RadioGroupItem id={`${id}-date`} value="date" />A date
            {expiry === "date" && (
              <Input
                type="date"
                min={tomorrowUtc(new Date())}
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  clear("expiry");
                }}
                aria-label="Ignore until"
                className="w-auto"
              />
            )}
          </label>
          {allowFixAvailable && (
            <label className="flex min-h-9 items-center gap-2 text-sm" htmlFor={`${id}-fix`}>
              <RadioGroupItem id={`${id}-fix`} value="fix_available" />
              Until a fix is available
            </label>
          )}
        </RadioGroup>
        {problems.expiry && <ErrorText message={problems.expiry} />}
      </fieldset>

      <p className="text-xs text-muted-foreground">
        It comes back by itself if it lapses, or if the finding becomes malicious or known
        exploited.
      </p>
      {save.error && <Failure failure={save.error.failure} />}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          Ignore {fingerprints.length === 1 ? "finding" : plural(fingerprints.length, "finding")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
