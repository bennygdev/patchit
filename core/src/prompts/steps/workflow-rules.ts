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

export const ZIZMOR_AUDITS = "https://docs.zizmor.sh/audits/";

export function ruleFix(ruleId: string): string | null {
  return RULE_FIXES.get(ruleId) ?? null;
}

export function ruleDocsUrl(ruleId: string): string {
  return `${ZIZMOR_AUDITS}#${encodeURIComponent(ruleId)}`;
}
