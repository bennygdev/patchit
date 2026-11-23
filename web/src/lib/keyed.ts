export type Keyed<T> = { key: string; item: T };

// React keys from each item's content, numbered on repeats ("a", "a#2"), so never the index
export function keyed<T>(items: readonly T[], keyOf: (item: T) => string = String): Keyed<T>[] {
  const used = new Set<string>();
  const next = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    let n = next.get(base) ?? 1;
    let key = n === 1 ? base : `${base}#${n}`;
    // A literal "a#2" in the list can't take the key a repeated "a" was given
    while (used.has(key)) {
      n += 1;
      key = `${base}#${n}`;
    }
    next.set(base, n + 1);
    used.add(key);
    return { key, item };
  });
}
