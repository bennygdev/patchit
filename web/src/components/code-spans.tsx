import { codeParts } from "@/lib/code-spans";

// React escapes every part: scanner and advisory text never becomes markup
export function CodeSpans({ text }: { text: string }) {
  return codeParts(text).map((part, i) =>
    part.code ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string
      <code key={i} className="font-mono text-[0.86em] font-normal">
        {part.text}
      </code>
    ) : (
      part.text
    ),
  );
}
