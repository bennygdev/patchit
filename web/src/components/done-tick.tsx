import { cn } from "cn";

const TICK = (
  <svg
    viewBox="0 0 16 16"
    className="size-[15px]"
    fill="none"
    stroke="currentColor"
    strokeWidth="3"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
    focusable="false"
  >
    <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
  </svg>
);

const TICK_CLASS =
  "absolute -top-[9px] -right-[9px] z-10 grid size-[26px] place-items-center rounded-full ring-3 ring-background";
// Green once marked; an outlined, neutral tick when the last scan still found it
const TONE = {
  confirmed: "bg-done text-done-foreground",
  unconfirmed: "border-2 border-foreground/45 bg-background text-foreground/60",
} as const;

// The green tick over a done tag's corner; pressing it takes the mark off
export function DoneTick({
  label,
  confirmed,
  onUndo,
}: {
  label: string;
  confirmed: boolean;
  onUndo?: () => void;
}) {
  const tone = TONE[confirmed ? "confirmed" : "unconfirmed"];
  if (!onUndo) {
    return (
      <span role="img" aria-label={label} title={label} className={cn(TICK_CLASS, tone)}>
        {TICK}
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={onUndo}
      aria-label={`${label} Undo`}
      title={`${label} Press to undo.`}
      className={cn(
        TICK_CLASS,
        tone,
        "cursor-pointer outline-offset-2 outline-foreground before:absolute before:-inset-[9px] focus-visible:outline-2",
      )}
    >
      {TICK}
    </button>
  );
}

// "Mark done": a ring and the words, quieter than a button
export function MarkDoneButton({
  onClick,
  disabled,
  title,
  className,
}: {
  onClick: () => void;
  disabled?: boolean;
  title: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-[12.5px] whitespace-nowrap text-foreground/75 outline-offset-2 outline-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 disabled:cursor-default disabled:opacity-50",
        className,
      )}
    >
      <span aria-hidden className="size-4 rounded-full border-[1.5px] border-foreground/25" />
      Mark done
      <span className="sr-only">: {title}</span>
    </button>
  );
}
