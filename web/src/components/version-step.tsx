import { cn } from "cn";

// "name 2.2.0 → 2.2.4": the old version struck through, the new one underlined in green
export function VersionStep({
  name,
  from,
  to,
  className,
}: {
  name?: string;
  from: string;
  to: string;
  className?: string;
}) {
  return (
    <span className={cn("font-mono", className)}>
      {name && `${name} `}
      <span className="sr-only">from </span>
      <s className="text-muted-foreground decoration-1">{from}</s>
      <span aria-hidden> → </span>
      <span className="sr-only"> to </span>
      <span className="text-foreground underline decoration-done/60 decoration-2 underline-offset-[3px]">
        {to}
      </span>
    </span>
  );
}
