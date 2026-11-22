export type TextPart = { readonly code: boolean; readonly text: string };

// Backtick spans in scanner text ("`_.template`"); an odd backtick out stays as typed
export function codeParts(text: string): TextPart[] {
  const parts = text.split("`");
  const paired =
    parts.length % 2 === 1 ? parts : [...parts.slice(0, -2), parts.slice(-2).join("`")];
  return paired
    .map((part, i) => ({ code: i % 2 === 1, text: part }))
    .filter((p) => p.code || p.text !== "");
}

// The same text for labels and screen readers, without the backticks
export const plainText = (text: string): string => text.replaceAll("`", "");
