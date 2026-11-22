import { capitalise } from "../../findings/format.ts";

const MAX_WORDS = 8;

// Betterleaks' descriptions open "Detected a GitHub Personal Access Token, potentially leading…"
const LEAD = /^(?:detected|identified|discovered|found|uncovered)\s+/i;
const HEDGE =
  /^(?:(?:an?|the)\s+)?(?:(?:potential|possible|likely)\s+)?(?:pattern\s+(?:that\s+may\s+indicate|resembling)\s+)?(?:(?:an?|the)\s+)?/i;
const END =
  /,|\.\s|\s+-\s|\s+(?:which|that|potentially|posing|risking|used|allowing|could|may|exposing|paired\s+with|embedded\s+in|provided\s+in|for\s+the)\s+/i;

// Title-cased common words the descriptions use; brand and product names keep their case
const COMMON = new Set(
  (
    "access account admin agent application app auth authentication authorization batch bearer " +
    "bot client config configuration connection consumer cookie credential credentials default " +
    "delivery deploy developer encryption feature file fine flag global grained header incoming " +
    "integration job key keys legacy license live management organization password personal " +
    "private production programmatic project public read refresh registration runner secret " +
    "sensitive server service session settings shared signing storage string tenant test token " +
    "tokens trigger upload user username webhook workspace write"
  ).split(" "),
);

const LOWER_NAMES = new Set(["npm", "ngrok"]);

const RULE_WORDS: Record<string, string> = {
  api: "API",
  aws: "AWS",
  ci: "CI",
  gcp: "GCP",
  github: "GitHub",
  gitlab: "GitLab",
  id: "ID",
  jwt: "JWT",
  oauth: "OAuth",
  pat: "personal access token",
  sdk: "SDK",
  ssh: "SSH",
  uri: "URI",
  url: "URL",
};

const lowerIfCommon = (word: string): string =>
  word
    .split("-")
    .map((part) =>
      /^[A-Z][a-z]+$/.test(part) && COMMON.has(part.toLowerCase()) ? part.toLowerCase() : part,
    )
    .join("-");

function fromDescription(description: string): string | null {
  let text = description.replace(LEAD, "").replace(HEDGE, "");
  text = (text.split(END)[0] ?? "").replace(/[.\s]+$/, "");
  text = text.replace(/\s*\([^()]*\)?$/, "");
  const [first = "", ...rest] = text.split(" ").filter((w) => w !== "");
  if (rest.length < 1 || rest.length >= MAX_WORDS || /\s(?:is|are)\s/i.test(` ${text} `)) {
    return null;
  }
  // "hardcoded password literal" gets a capital; "npm" and mixed case ("eBay", "crates.io") don't
  const head = /^[a-z][a-z-]*$/.test(first) && !LOWER_NAMES.has(first) ? capitalise(first) : first;
  return [head, ...rest.map(lowerIfCommon)].join(" ");
}

function fromRuleId(ruleId: string): string {
  const words = ruleId
    .replace(/\.\d+$/, "")
    .split(/[-_]/)
    .filter((w) => w !== "")
    .map((w) => RULE_WORDS[w.toLowerCase()] ?? w.toLowerCase());
  return capitalise(words.join(" ")) || ruleId;
}

// DESIGN.md §3.1: a secret's title names what leaked, "GitHub personal access token"
export function secretTitle(description: string, ruleId: string): string {
  return fromDescription(description) ?? fromRuleId(ruleId);
}
