import { foldCase } from "./rules.ts";

export type ClaimKind = "file" | "dir";

export type PathClaims = {
  // False when the path clashes with an earlier one once case-folded (DESIGN.md §6.4)
  claim(segments: readonly string[], kind: ClaimKind): boolean;
};

type Claimed = { spelling: string; kind: ClaimKind };

export function createPathClaims(): PathClaims {
  const claimed = new Map<string, Claimed>();
  return {
    claim(segments, kind) {
      const added: [string, Claimed][] = [];
      let prefix = "";
      for (const [index, segment] of segments.entries()) {
        prefix = index === 0 ? segment : `${prefix}/${segment}`;
        const want: ClaimKind = index === segments.length - 1 ? kind : "dir";
        const key = foldCase(prefix);
        const earlier = claimed.get(key);
        if (earlier === undefined) {
          added.push([key, { spelling: prefix, kind: want }]);
          continue;
        }
        // Only the same folder, spelled the same way, may appear twice
        if (earlier.spelling !== prefix || earlier.kind !== "dir" || want !== "dir") return false;
      }
      for (const [key, value] of added) claimed.set(key, value);
      return true;
    },
  };
}
