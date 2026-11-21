// ISO strings with and without milliseconds sort wrongly as text, so times compare as numbers
export function timeOf(iso: string): number {
  return Date.parse(iso);
}

export function compareTimes(a: string, b: string): number {
  return timeOf(a) - timeOf(b);
}
