// "41%", "0.4%", or "<0.1%" for EPSS probabilities
export function percent(probability: number): string {
  const value = probability * 100;
  if (value >= 1) return `${Math.round(value)}%`;
  const tenth = Math.round(value * 10) / 10;
  return tenth >= 0.1 ? `${tenth}%` : value === 0 ? "0%" : "<0.1%";
}

const SUFFIX: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const suffix = SUFFIX[n % 10] ?? "th";
  return `${n}${suffix}`;
}

export function percentile(value: number): string {
  return `${ordinal(Math.round(value * 100))} percentile`;
}

export function score(value: number): string {
  return value.toFixed(1);
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Fits text into the API's limit, marking the cut; zod counts UTF-16 units, and so does this
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let kept = "";
  for (const char of text) {
    if (kept.length + char.length > max - 1) break;
    kept += char;
  }
  return `${kept}…`;
}
