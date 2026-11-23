import { codeParts } from "@/lib/code-spans";
import { keyed } from "@/lib/keyed";

// React escapes every part: scanner and advisory text never becomes markup
export function CodeSpans({ text }: { text: string }) {
  return keyed(codeParts(text), (p) => p.text).map(({ key, item: part }) =>
    part.code ? (
      <code key={key} className="font-mono text-[0.86em] font-normal">
        {part.text}
      </code>
    ) : (
      part.text
    ),
  );
}
