const KEPT = 2;

function splitRoot(parts: string[]): { head: string[]; rest: string[] } {
  const [first = "", second, server, share] = parts;
  if (first === "" && second === "" && server && share) {
    return { head: [`\\\\${server}\\${share}`], rest: parts.slice(4) };
  }
  if (first === "" || first === "~" || /^[A-Za-z]:$/.test(first)) {
    return { head: [first], rest: parts.slice(1) };
  }
  return { head: [], rest: parts };
}

// A folder path shortened in the middle: the root and the last two folders, as C:\…\code\app
export function shortPath(path: string): string {
  const sep = path.match(/[\\/]/)?.[0];
  if (sep === undefined) return path;
  const { head, rest } = splitRoot(path.split(/[\\/]/));
  const parts = rest.filter((p) => p !== "");
  if (parts.length <= KEPT + 1) return path;
  return [...head, "…", ...parts.slice(-KEPT)].join(sep);
}
