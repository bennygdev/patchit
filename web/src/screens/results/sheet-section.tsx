import type { ReactNode, Ref } from "react";

// A titled part of the finding sheet, one under another
export function SheetSection({
  title,
  children,
  headingRef,
}: {
  title: ReactNode;
  children: ReactNode;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <section className="grid min-w-0 gap-2.5 px-4 pt-5 md:px-[18px]">
      <h3
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="scroll-mt-4 text-[13px] font-medium text-muted-foreground outline-none"
      >
        {title}
      </h3>
      {children}
    </section>
  );
}
