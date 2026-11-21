// Hash routes, so the SPA needs no router and the server serves one index.html (DESIGN.md §16.18)
export type Route =
  | { name: "repos" }
  | { name: "welcome" }
  // DESIGN.md §16.8: an uploaded repository is scanned again by picking its folder again
  | { name: "upload"; repoId: string }
  | { name: "github" }
  | { name: "findings"; repoId: string; fingerprint: string | null }
  | { name: "scans" }
  | { name: "scan"; scanId: string }
  | { name: "settings" };

export type Section = "repos" | "scans" | "settings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINGERPRINT = /^[0-9a-f]{64}$/;

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const [first, id, sub, fingerprint] = parts;
  if (first === "welcome" && parts.length === 1) return { name: "welcome" };
  if (first === "github" && parts.length === 1) return { name: "github" };
  if (first === "settings" && parts.length === 1) return { name: "settings" };
  if (first === "scans" && parts.length === 1) return { name: "scans" };
  if (first === "scans" && id && UUID.test(id) && parts.length === 2) {
    return { name: "scan", scanId: id };
  }
  if (first === "repos" && id && UUID.test(id)) {
    if (parts.length === 2) return { name: "findings", repoId: id, fingerprint: null };
    if (sub === "upload" && parts.length === 3) return { name: "upload", repoId: id };
    if (sub === "findings" && fingerprint && FINGERPRINT.test(fingerprint) && parts.length === 4) {
      return { name: "findings", repoId: id, fingerprint };
    }
  }
  return { name: "repos" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "repos":
      return "#/";
    case "welcome":
    case "github":
    case "scans":
    case "settings":
      return `#/${route.name}`;
    case "scan":
      return `#/scans/${route.scanId}`;
    case "upload":
      return `#/repos/${route.repoId}/upload`;
    case "findings":
      return route.fingerprint
        ? `#/repos/${route.repoId}/findings/${route.fingerprint}`
        : `#/repos/${route.repoId}`;
  }
}

export function sectionOf(route: Route): Section {
  if (route.name === "scans" || route.name === "scan") return "scans";
  if (route.name === "settings") return "settings";
  return "repos";
}
