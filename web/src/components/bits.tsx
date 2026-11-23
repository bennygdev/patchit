import { cn } from "cn";
import { AlertCircle, Check, Copy, ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { ApiFailure } from "@/api/client";
import { CodeSpans } from "@/components/code-spans";
import { Button } from "@/components/ui/button";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-[21px] leading-[1.15] font-[650] font-stretch-[112%] tracking-[-0.02em] break-words md:text-[28px]">
          {title}
        </h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

// An empty area with one action (Primer's blankslate)
export function Blankslate({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && (
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">{children}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function ErrorText({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  );
}

export function Failure({ failure }: { failure: ApiFailure }) {
  return <ErrorText message={failure.error.message} />;
}

// Links leave only to https pages, with no referrer (DESIGN.md §13.6)
export function OutLink({
  href,
  children,
  title,
}: {
  href: string;
  children: ReactNode;
  title?: string;
}) {
  if (!href.startsWith("https://")) return <span>{children}</span>;
  return (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 underline decoration-foreground/30 underline-offset-4 hover:decoration-foreground"
    >
      {children}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );
}

export function CopyButton({
  text,
  label = "Copy",
  variant = "outline",
  iconOnly = false,
}: {
  text: string;
  label?: string;
  variant?: "outline" | "default";
  iconOnly?: boolean;
}) {
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
    setTimeout(() => setCopied("no"), 2000);
  };
  if (iconOnly) {
    const said = copied === "yes" ? "Copied" : copied === "failed" ? "Couldn't copy" : label;
    return (
      <Button variant="ghost" size="icon-xs" onClick={copy} aria-label={said} title={said}>
        {copied === "yes" ? <Check /> : <Copy />}
      </Button>
    );
  }
  return (
    <Button variant={variant} onClick={copy}>
      {copied === "yes" ? <Check /> : <Copy />}
      {copied === "yes" ? "Copied" : copied === "failed" ? "Couldn't copy: select the text" : label}
    </Button>
  );
}

// Text from a repository, an advisory or an AI, shown as text only (DESIGN.md §10.10, §13.6)
export function UntrustedText({
  text,
  className,
  codeSpans = false,
}: {
  text: string;
  className?: string;
  codeSpans?: boolean;
}) {
  return (
    <p className={cn("whitespace-pre-wrap break-words", className)}>
      {codeSpans ? <CodeSpans text={text} /> : text}
    </p>
  );
}

export function CodeBlock({ text, label }: { text: string; label: string }) {
  return (
    <figure className="min-w-0">
      <figcaption className="sr-only">{label}</figcaption>
      <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed whitespace-pre">
        {text}
      </pre>
    </figure>
  );
}

export function ProgressBar({ value, max, label }: { value: number; max: number; label: string }) {
  return (
    <progress
      value={value}
      max={max}
      aria-label={label}
      className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
    />
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

export function Section({
  title,
  description,
  children,
  id,
  headingId,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  id?: string;
  headingId?: string;
}) {
  return (
    <section id={id} className="scroll-mt-20 rounded-xl border bg-card p-4 md:p-5">
      <h2 id={headingId} className="font-display text-[15.5px] font-semibold">
        {title}
      </h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// A section set apart by its heading and space alone, with no box (Settings)
export function HeaderSection({
  title,
  description,
  children,
  id,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <h2 className="font-display text-[19px] leading-tight font-[650] font-stretch-[106%] tracking-[-0.01em]">
        {title}
      </h2>
      {description && (
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{description}</p>
      )}
      <div className="mt-5">{children}</div>
    </section>
  );
}
