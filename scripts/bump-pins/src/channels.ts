import { type Outcome, ok, refused, shortHash } from "./checks.ts";

const SUM_LINE = /^([0-9a-f]{64}) [ *](\S+)$/;

// sha256sum's format; anything else, or a name listed twice with two hashes, refuses the file
export function parseChecksums(text: string, file: string): Outcome<Map<string, string>> {
  const sums = new Map<string, string>();
  for (const [index, line] of text.split("\n").entries()) {
    const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (trimmed === "") continue;
    const match = SUM_LINE.exec(trimmed);
    const hash = match?.[1];
    const name = match?.[2];
    if (hash === undefined || name === undefined) {
      return refused("project-sha256", `${file} line ${index + 1} isn't a SHA-256 line.`);
    }
    const seen = sums.get(name);
    if (seen !== undefined && seen !== hash) {
      return refused("project-sha256", `${file} lists ${name} twice with different hashes.`);
    }
    sums.set(name, hash);
  }
  return ok(sums);
}

export type Channels = {
  readonly name: string;
  readonly local: string;
  readonly github: string | null;
  readonly project: string | null;
  readonly projectLabel: string;
};

// DESIGN.md §4.2: our hash, GitHub's digest and the project's own SHA-256 must all agree
export function compareChannels(c: Channels): Outcome<string> {
  if (c.github === null) {
    return refused("github-digest", `GitHub lists no SHA-256 digest for ${c.name}.`);
  }
  if (c.project === null) {
    return refused("project-sha256", `${c.projectLabel} has no SHA-256 for ${c.name}.`);
  }
  const { local, github, project } = c;
  if (local === github && local === project) return ok(`${c.name} ${shortHash(local)}`);
  const values = `ours ${shortHash(local)}, GitHub's digest ${shortHash(github)}, ${c.projectLabel} ${shortHash(project)}`;
  if (local === github) {
    return refused("project-sha256", `${c.projectLabel} disagrees for ${c.name} (${values}).`);
  }
  if (local === project) {
    return refused("github-digest", `GitHub's digest disagrees for ${c.name} (${values}).`);
  }
  return refused("local-hash", `The downloaded ${c.name} matches neither channel (${values}).`);
}

// Files with no second channel (signatures, provenance) are checked against GitHub's digest alone
export function compareDigest(name: string, local: string, github: string | null): Outcome<string> {
  if (github === null) {
    return refused("github-digest", `GitHub lists no SHA-256 digest for ${name}.`);
  }
  if (local !== github) {
    return refused(
      "local-hash",
      `The downloaded ${name} doesn't match GitHub's digest (ours ${shortHash(local)}, GitHub's ${shortHash(github)}).`,
    );
  }
  return ok(`${name} ${shortHash(local)}`);
}
