// The parts of SARIF 2.1.0 that patchit writes; tests check them against the official schema

export type SarifLevel = "error" | "warning" | "note";

export type SarifMessage = { text: string };

export type SarifLocation = {
  physicalLocation: {
    artifactLocation: { uri: string; uriBaseId: string };
    region: { startLine: number; endLine?: number };
  };
};

export type SarifSuppression = {
  kind: "inSource" | "external";
  status: "accepted";
  guid?: string;
  justification: string;
  location?: SarifLocation;
  properties?: { patchit: Record<string, unknown> };
};

export type SarifResult = {
  ruleId: string;
  ruleIndex: number;
  kind: "fail";
  level: SarifLevel;
  message: SarifMessage;
  locations: [SarifLocation];
  partialFingerprints: { primaryLocationLineHash: string; "patchit/v1": string };
  suppressions: SarifSuppression[];
  properties: { patchit: Record<string, unknown> };
};

export type SarifRule = {
  id: string;
  shortDescription: SarifMessage;
  fullDescription: SarifMessage;
  helpUri: string;
  help: SarifMessage;
  defaultConfiguration: { level: SarifLevel };
  properties: { tags: string[]; "security-severity"?: string };
};

export type SarifToolComponent = {
  name: string;
  version: string;
  informationUri: string;
};

export type SarifNotification = { level: SarifLevel; message: SarifMessage };

// How many of a run's results were left out to fit GitHub's limits, and why
export type SarifTrimmed = {
  total: number;
  kept: number;
  resultsPerRun: boolean;
  fileSize: boolean;
  message: string;
};

export type SarifRun = {
  tool: { driver: SarifToolComponent & { rules: SarifRule[] } };
  conversion: { tool: { driver: SarifToolComponent } };
  invocations: [{ executionSuccessful: boolean; toolExecutionNotifications: SarifNotification[] }];
  automationDetails: { id: string };
  versionControlProvenance?: [{ repositoryUri: string; revisionId?: string; branch?: string }];
  originalUriBaseIds: Record<string, { description: SarifMessage }>;
  results: SarifResult[];
  properties: { patchit: { scanId: string; results: number; trimmed: SarifTrimmed | null } };
};

export type SarifLog = {
  $schema: string;
  version: "2.1.0";
  runs: SarifRun[];
  properties?: { patchit: Record<string, unknown> };
};
