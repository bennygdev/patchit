const CVE_PATTERN = /^CVE-\d{4}-\d{4,19}$/;

export function isCveId(value: string): boolean {
  return CVE_PATTERN.test(value);
}

// Lookups ignore case and surrounding spaces; anything that isn't a CVE ID finds nothing
export function normaliseCve(value: string): string | null {
  const upper = value.trim().toUpperCase();
  return CVE_PATTERN.test(upper) ? upper : null;
}
