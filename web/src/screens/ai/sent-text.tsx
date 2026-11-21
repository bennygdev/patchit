// Text that goes to a provider, exactly as sent: wrapped, monospace, and scrollable by keyboard too
export function SentText({ text, label }: { text: string; label: string }) {
  return (
    <section
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take focus
      tabIndex={0}
      aria-label={label}
      className="max-h-72 min-w-0 overflow-auto rounded-lg border bg-muted/50 p-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
        {text}
      </pre>
    </section>
  );
}
