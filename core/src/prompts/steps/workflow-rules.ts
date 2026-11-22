// DESIGN.md §9.6: what each zizmor rule's fix is, for the prompt and the finding sheet
const RULE_FIXES: ReadonlyMap<string, string> = new Map([
  [
    "template-injection",
    `move each \`\${{ … }}\` used in \`run:\` into the step's \`env:\`, and use the variable, quoted, in the script.`,
  ],
  [
    "artipacked",
    "add `persist-credentials: false` to each `actions/checkout` step, unless a later step pushes with those credentials (then tell the user).",
  ],
  [
    "excessive-permissions",
    "add `permissions: {}` at the top, and grant each job only what it needs.",
  ],
  [
    "dangerous-triggers",
    "explain the risk to the user. Don't change the trigger unless the user agrees.",
  ],
]);

// The same fixes said to a person in the finding sheet, where the prompt's text talks to the agent
const SHEET_FIXES: ReadonlyMap<string, string> = new Map([
  [
    "artipacked",
    "add `persist-credentials: false` to each `actions/checkout` step, unless a later step pushes with those credentials.",
  ],
  [
    "dangerous-triggers",
    "this trigger can run with the repository's secrets on code from forks. Check that the workflow never checks out or runs that code, or move it to a safer trigger.",
  ],
]);

export const ZIZMOR_AUDITS = "https://docs.zizmor.sh/audits/";

export function ruleFix(ruleId: string): string | null {
  return RULE_FIXES.get(ruleId) ?? null;
}

export function sheetFix(ruleId: string): string | null {
  return SHEET_FIXES.get(ruleId) ?? ruleFix(ruleId);
}

export function ruleDocsUrl(ruleId: string): string {
  return `${ZIZMOR_AUDITS}#${encodeURIComponent(ruleId)}`;
}
