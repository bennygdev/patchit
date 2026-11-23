const STEPS = [
  {
    title: "Scan",
    text: "OSV-Scanner, Betterleaks and zizmor check your dependencies, secrets and workflows, on this computer.",
  },
  {
    title: "Rank",
    text: "What attackers are using comes first: malicious packages, known exploited flaws, leaked secrets, then likely exploited ones.",
  },
  {
    title: "Fix",
    text: "Each fix gets a prompt for the coding agent you already use.",
  },
];

// The first run's how-it-works strip: three columns on desktop, stacked on phones
export function FirstRunSteps() {
  return (
    <ol aria-label="How patchit works" className="mb-6 grid gap-4 md:mb-8 md:grid-cols-3 md:gap-6">
      {STEPS.map((step, i) => (
        <li key={step.title} className="border-t pt-3">
          <p className="flex items-baseline gap-2.5">
            <span
              aria-hidden
              className="font-display text-[34px] leading-[0.9] font-extrabold font-stretch-[62%] tracking-[-0.02em] text-muted-foreground tabular-nums"
            >
              {i + 1}
            </span>
            <span className="font-display text-[15.5px] font-semibold">{step.title}</span>
          </p>
          <p className="mt-1.5 text-sm text-muted-foreground">{step.text}</p>
        </li>
      ))}
    </ol>
  );
}
