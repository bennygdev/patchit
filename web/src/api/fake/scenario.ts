// The prototype's switches for states a real run reaches on its own; the fake client reads them
export type DeviceOutcome = "auto" | "pending" | "connected" | "expired" | "denied" | "failed";
export type ScanOutcome =
  | "clean"
  | "osv_timeout"
  | "offline_missing"
  | "no_workflows"
  | "zizmor_unparsed"
  | "source_failed";
export type AiOutcome =
  | "agreed"
  | "ask_first"
  | "no_provider"
  | "auto_off"
  | "rate_limited"
  | "unreachable"
  | "bad_answer"
  | "training_tier";

export type Scenario = {
  firstRun: boolean;
  mode: "npx" | "docker";
  githubApp: boolean;
  // Without git, history scans are refused (DESIGN.md §5.10)
  git: boolean;
  device: DeviceOutcome;
  scan: ScanOutcome;
  ai: AiOutcome;
};

export const defaultScenario: Scenario = {
  firstRun: false,
  mode: "npx",
  githubApp: true,
  git: true,
  device: "auto",
  scan: "clean",
  ai: "ask_first",
};

let current: Scenario = defaultScenario;
const listeners = new Set<() => void>();

export function getScenario(): Scenario {
  return current;
}

export function setScenario(patch: Partial<Scenario>): void {
  current = { ...current, ...patch };
  for (const listener of listeners) listener();
}

export function subscribeScenario(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Options<T> = { value: T; label: string }[];

export const deviceOptions: Options<DeviceOutcome> = [
  { value: "auto", label: "Connects after 10 seconds" },
  { value: "pending", label: "Keeps waiting" },
  { value: "connected", label: "Connected" },
  { value: "expired", label: "Code expired" },
  { value: "denied", label: "Denied on GitHub" },
  { value: "failed", label: "GitHub error" },
];

export const modeOptions: Options<Scenario["mode"]> = [
  { value: "npx", label: "npx (any folder path)" },
  { value: "docker", label: "Docker (folders under /src)" },
];

export const scanOptions: Options<ScanOutcome> = [
  { value: "clean", label: "Every scanner finishes" },
  { value: "osv_timeout", label: "OSV-Scanner times out" },
  { value: "offline_missing", label: "Offline database missing" },
  { value: "no_workflows", label: "No workflow files" },
  { value: "zizmor_unparsed", label: "A workflow can't be parsed" },
  { value: "source_failed", label: "Download fails" },
];

export const aiOptions: Options<AiOutcome> = [
  { value: "ask_first", label: "Asks before the first send" },
  { value: "agreed", label: "Already agreed" },
  { value: "no_provider", label: "No provider set" },
  { value: "auto_off", label: "Explain automatically off" },
  { value: "rate_limited", label: "Rate limited" },
  { value: "unreachable", label: "Provider can't be reached" },
  { value: "bad_answer", label: "Answers in the wrong form" },
  { value: "training_tier", label: "Gemini free tier" },
];
