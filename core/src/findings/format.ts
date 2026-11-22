// The nudge undoes float error (0.29 * 100 is 28.999…), never a real fraction of an EPSS score
const FLOAT_NUDGE = 1e-9;

// "41%", "0.4%", or "<0.1%" for EPSS probabilities. Rounded down, so 4.6% never reads as the
// 5% line it's under (DESIGN.md §3.5)
export function percent(probability: number): string {
  const value = probability * 100;
  if (value >= 1) return `${Math.floor(value + FLOAT_NUDGE)}%`;
  const tenth = Math.floor(value * 10 + FLOAT_NUDGE) / 10;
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

// A scanner version as shown and in prompts: "2.7.1", never the tag's "v2.7.1"
export function bareVersion(version: string): string {
  return version.replace(/^v(?=\d)/, "");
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
