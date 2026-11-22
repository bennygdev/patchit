const SHA = /^[0-9a-f]{40}$/;
const PAGE_SUFFIX = /\.(html?|php|aspx?)$/i;
const MAX_PART = 60;

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const short = (part: string) => (SHA.test(part) ? part.slice(0, 7) : part);

const capped = (part: string) =>
  part.length > MAX_PART ? `${part.slice(0, MAX_PART - 1)}…` : part;

// github.com/<owner>/<repo>/<kind>/…: the repository, then the commit, pull, issue or file
function githubPart(segments: readonly string[]): string {
  const [owner = "", repo = "", kind, id] = segments;
  if (segments.length < 2 || owner === "advisories") return segments.at(-1) ?? "";
  const project = `${owner}/${repo}`;
  if (segments.length === 2) return project;
  const last = segments.at(-1) ?? "";
  if (kind === "commit" && id) return `${project} commit ${short(id)}`;
  if (kind === "pull" && segments[4] === "commits" && segments[5]) {
    return `${project} commit ${short(segments[5])}`;
  }
  if (kind === "pull" && id) return `${project} pull ${id}`;
  if (kind === "issues" && id) return `${project} issue ${id}`;
  return `${project} ${short(last)}`;
}

// An advisory reference as "host · last meaningful part" (NVD's CVE ID, a GitHub commit)
export function referenceLabel(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const host = parsed.hostname.replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter(Boolean).map(decoded);
  const queryId = parsed.searchParams.get("id");
  const part =
    host === "github.com"
      ? githubPart(segments)
      : queryId
        ? queryId
        : short((segments.at(-1) ?? "").replace(PAGE_SUFFIX, ""));
  return part === "" ? host : `${host} · ${capped(part)}`;
}
