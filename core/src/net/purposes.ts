export type NetPurpose =
  | "github-oauth"
  | "github-api"
  | "github-tarball"
  | "scanner-download"
  | "threat-kev"
  | "threat-epss"
  | "osv-query"
  | "ai-anthropic"
  | "ai-openai"
  | "ai-gemini"
  | "ai-ollama"
  | "ai-compatible";

export type NetMethod = "GET" | "POST";

export type NetRule = {
  readonly origins: readonly string[];
  readonly redirectTargets: readonly string[];
  readonly methods: readonly NetMethod[];
  readonly credentials: boolean;
  readonly timeoutMs: number;
  readonly maxBytes: number;
};

export const MAX_REDIRECTS = 3;

const KIB = 1024;
const MIB = 1024 * KIB;
const GIB = 1024 * MIB;
const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const API_TIMEOUT_MS = 30 * SECOND;
export const GITHUB_OAUTH_MAX_BYTES = 64 * KIB;
export const GITHUB_API_MAX_BYTES = 8 * MIB;
export const GITHUB_TARBALL_TIMEOUT_MS = 30 * MINUTE;
export const GITHUB_TARBALL_MAX_BYTES = 2 * GIB;
// DESIGN.md §4.3, §7.1 and §7.2 give these defaults
export const SCANNER_DOWNLOAD_TIMEOUT_MS = 10 * MINUTE;
export const SCANNER_DOWNLOAD_MAX_BYTES = 256 * MIB;
export const KEV_TIMEOUT_MS = 2 * MINUTE;
export const KEV_MAX_BYTES = 32 * MIB;
export const EPSS_TIMEOUT_MS = 5 * MINUTE;
export const EPSS_MAX_BYTES = 64 * MIB;
export const OSV_QUERY_MAX_BYTES = 16 * MIB;
export const AI_TIMEOUT_MS = 5 * MINUTE;
export const LOCAL_AI_TIMEOUT_MS = 10 * MINUTE;
export const AI_MAX_BYTES = 4 * MIB;

const GITHUB = "https://github.com";
const GITHUB_API = "https://api.github.com";
const CODELOAD = "https://codeload.github.com";
const RELEASE_ASSETS = "https://release-assets.githubusercontent.com";
const EPSS = "https://epss.empiricalsecurity.com";

function rule(value: NetRule): NetRule {
  return Object.freeze({
    ...value,
    origins: Object.freeze([...value.origins]),
    redirectTargets: Object.freeze([...value.redirectTargets]),
    methods: Object.freeze([...value.methods]),
  });
}

// DESIGN.md §17.2. ai-ollama and ai-compatible get their one origin from the user's base URL
export const PURPOSES: Readonly<Record<NetPurpose, NetRule>> = Object.freeze({
  "github-oauth": rule({
    origins: [GITHUB],
    redirectTargets: [],
    methods: ["POST"],
    credentials: false,
    timeoutMs: API_TIMEOUT_MS,
    maxBytes: GITHUB_OAUTH_MAX_BYTES,
  }),
  "github-api": rule({
    origins: [GITHUB_API],
    redirectTargets: [GITHUB_API],
    methods: ["GET"],
    credentials: true,
    timeoutMs: API_TIMEOUT_MS,
    maxBytes: GITHUB_API_MAX_BYTES,
  }),
  "github-tarball": rule({
    origins: [GITHUB_API],
    redirectTargets: [GITHUB_API, CODELOAD],
    methods: ["GET"],
    credentials: true,
    timeoutMs: GITHUB_TARBALL_TIMEOUT_MS,
    maxBytes: GITHUB_TARBALL_MAX_BYTES,
  }),
  "scanner-download": rule({
    origins: [GITHUB],
    redirectTargets: [RELEASE_ASSETS],
    methods: ["GET"],
    credentials: false,
    timeoutMs: SCANNER_DOWNLOAD_TIMEOUT_MS,
    maxBytes: SCANNER_DOWNLOAD_MAX_BYTES,
  }),
  "threat-kev": rule({
    origins: ["https://www.cisa.gov"],
    redirectTargets: [],
    methods: ["GET"],
    credentials: false,
    timeoutMs: KEV_TIMEOUT_MS,
    maxBytes: KEV_MAX_BYTES,
  }),
  "threat-epss": rule({
    origins: [EPSS],
    redirectTargets: [EPSS],
    methods: ["GET"],
    credentials: false,
    timeoutMs: EPSS_TIMEOUT_MS,
    maxBytes: EPSS_MAX_BYTES,
  }),
  "osv-query": rule({
    origins: ["https://api.osv.dev"],
    redirectTargets: [],
    methods: ["POST"],
    credentials: false,
    timeoutMs: API_TIMEOUT_MS,
    maxBytes: OSV_QUERY_MAX_BYTES,
  }),
  "ai-anthropic": rule({
    origins: ["https://api.anthropic.com"],
    redirectTargets: [],
    methods: ["GET", "POST"],
    credentials: true,
    timeoutMs: AI_TIMEOUT_MS,
    maxBytes: AI_MAX_BYTES,
  }),
  "ai-openai": rule({
    origins: ["https://api.openai.com"],
    redirectTargets: [],
    methods: ["GET", "POST"],
    credentials: true,
    timeoutMs: AI_TIMEOUT_MS,
    maxBytes: AI_MAX_BYTES,
  }),
  "ai-gemini": rule({
    origins: ["https://generativelanguage.googleapis.com"],
    redirectTargets: [],
    methods: ["GET", "POST"],
    credentials: true,
    timeoutMs: AI_TIMEOUT_MS,
    maxBytes: AI_MAX_BYTES,
  }),
  "ai-ollama": rule({
    origins: [],
    redirectTargets: [],
    methods: ["GET", "POST"],
    credentials: true,
    timeoutMs: LOCAL_AI_TIMEOUT_MS,
    maxBytes: AI_MAX_BYTES,
  }),
  "ai-compatible": rule({
    origins: [],
    redirectTargets: [],
    methods: ["GET", "POST"],
    credentials: true,
    timeoutMs: LOCAL_AI_TIMEOUT_MS,
    maxBytes: AI_MAX_BYTES,
  }),
});
