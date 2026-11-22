import type { FindingView } from "@patchit/core/api/findings";
import { cn } from "cn";
import { severityText } from "@/lib/format";
import { ladderCells } from "@/lib/triage";

// A score out of 10 as ten cells, filled up to the score, with the number and its word
export function CvssLadder({ severity }: { severity: FindingView["severity"] }) {
  const word = severityText[severity.label].toLowerCase();
  const score = severity.score === null ? null : severity.score.toFixed(1);
  const source = severity.source === "cvss" ? "CVSS" : "Severity";
  return (
    <span className="inline-flex flex-wrap items-center gap-y-1">
      <span
        role="img"
        aria-label={score === null ? `Severity ${word}` : `${source} ${score} of 10, ${word}`}
        className="inline-flex gap-0.5"
      >
        {ladderCells(severity.score).map((cell) => (
          <span
            key={cell.point}
            className={cn(
              "h-3.5 w-2.5 rounded-[2px]",
              cell.filled ? "bg-foreground" : "bg-border",
              cell.point === 1 && "rounded-l-[4px]",
              cell.point === 10 && "rounded-r-[4px]",
            )}
          />
        ))}
      </span>
      <span aria-hidden className="ml-2 font-semibold">
        {score === null ? word : `${score} ${word}`}
        {score !== null && severity.source !== "cvss" && (
          <span className="font-normal text-muted-foreground"> ({severity.source})</span>
        )}
      </span>
    </span>
  );
}
