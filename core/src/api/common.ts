import { z } from "zod";

// DESIGN.md §16.1: IDs, times and dates
export const uuid = z.uuid();
export const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
export const unitId = z.string().regex(/^[0-9a-f]{16}$/);
export const isoTime = z.iso.datetime();
export const isoDate = z.iso.date();
// A git commit: SHA-1, or SHA-256 for repositories in git's newer object format
export const commitId = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

export const catalogVersion = z.string().min(1).max(64);
export const modelVersion = z.string().min(1).max(64);

// Links the UI shows are https only (DESIGN.md §13.6, §17.4)
export const httpsUrl = z.url({ protocol: /^https$/ }).max(2048);

// A body with nothing to say is {} (DESIGN.md §13.4)
export const emptyBody = z.strictObject({});

// DESIGN.md §16.4: the shared enums
export const tier = z.enum(["malicious", "kev", "leaked_secret", "likely_exploited", "other"]);
export type Tier = z.infer<typeof tier>;

export const kind = z.enum(["package", "secret", "workflow"]);
export type Kind = z.infer<typeof kind>;

export const lane = z.enum(["osv", "betterleaks", "betterleaks-history", "zizmor"]);
export type Lane = z.infer<typeof lane>;

export const scannerTool = z.enum(["osv-scanner", "betterleaks", "zizmor"]);
export type ScannerTool = z.infer<typeof scannerTool>;

export const severityLabel = z.enum(["critical", "high", "medium", "low", "none", "unknown"]);
export type SeverityLabel = z.infer<typeof severityLabel>;

export const lifecycle = z.enum(["new", "persisting", "reopened", "not_observed", "resolved"]);
export type Lifecycle = z.infer<typeof lifecycle>;

export const reopenReason = z.enum(["seen_again", "ignore_expired", "fix_available", "tier_rose"]);
export type ReopenReason = z.infer<typeof reopenReason>;

export const triage = z.enum(["open", "ignored", "suppressed"]);
export type Triage = z.infer<typeof triage>;

export const providerId = z.enum(["anthropic", "openai", "gemini", "ollama", "openai-compatible"]);
export type ProviderId = z.infer<typeof providerId>;

export const keyName = z.enum(["anthropic", "openai", "gemini", "openai-compatible", "github"]);
export type KeyName = z.infer<typeof keyName>;

export const scanStatus = z.enum(["queued", "running", "done", "failed", "cancelled"]);
export type ScanStatus = z.infer<typeof scanStatus>;

export const laneState = z.enum(["queued", "running", "done", "failed", "not_checked"]);
export type LaneState = z.infer<typeof laneState>;

export const aiPassState = z.enum([
  "off",
  "no_provider",
  "awaiting_consent",
  "queued",
  "running",
  "paused_rate_limit",
  "done",
  "stopped",
  "failed",
]);
export type AiPassState = z.infer<typeof aiPassState>;

export const sourceKind = z.enum(["github", "local", "upload"]);
export type SourceKind = z.infer<typeof sourceKind>;

export const runMode = z.enum(["npx", "docker"]);
export type RunMode = z.infer<typeof runMode>;

// DESIGN.md §6.4: why a path was skipped
export const skipReason = z.enum([
  "symlink",
  "hardlink",
  "device",
  "case_clash",
  "reserved_name",
  "too_long",
  "default_skip",
  "too_large",
]);
export type SkipReason = z.infer<typeof skipReason>;

// A path relative to the scan root, as DESIGN.md §3.1 stores it
export const repoPath = z.string().min(1).max(1024);
export const lineNumber = z.int().positive();
export const advisoryId = z.string().min(1).max(100);

// Open findings per rank tier, ranked at read time like the findings list (DESIGN.md §3.5)
export const tierCounts = z.strictObject({
  malicious: z.int().min(0),
  kev: z.int().min(0),
  leaked_secret: z.int().min(0),
  likely_exploited: z.int().min(0),
  other: z.int().min(0),
});
export type TierCounts = z.infer<typeof tierCounts>;

export const findingCounts = z.strictObject({
  open: z.int().min(0),
  newSinceLast: z.int().min(0),
  malicious: z.int().min(0),
  kev: z.int().min(0),
  tiers: tierCounts,
  // The counted scan had no finished scan before it, so nothing in it is new
  firstScan: z.boolean(),
});
export type FindingCounts = z.infer<typeof findingCounts>;

export const baseline = z.strictObject({
  scanId: uuid,
  setAt: isoTime,
  isFirstScan: z.boolean(),
});
export type Baseline = z.infer<typeof baseline>;
