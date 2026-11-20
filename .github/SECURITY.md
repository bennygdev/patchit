# Security policy

patchit is in early design: there's no release yet, and nothing in it has been reviewed or audited outside the project.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: open the repository's **Security** tab and click **Report a vulnerability**. Please don't open a public issue, pull request or discussion.

Design flaws count too, including in plans before any code implements them. In scope:

- **Prompt injection:** content in a scanned repository that steers the AI explanation, the fix prompt, or the coding agent the user pastes it into.
- **Leaks:** anything that sends code, API keys or GitHub tokens anywhere other than what the README documents.
- **Scanner supply chain:** flaws in how patchit pins, downloads and verifies the scanners it runs.
- **Running the scanned code:** anything that makes patchit run code from a scanned project.
- **Hidden findings:** a scanned repository hiding findings from patchit.

A useful report includes:

- the affected component, version or commit, and platform;
- steps to reproduce or a proof of concept;
- the impact you expect.

Please don't include real secrets, or code you don't have the right to share, in a report.

## What to expect

- An acknowledgement within 7 days.
- An initial assessment within 30 days.
- Coordinated disclosure: the fix lands first, then a GitHub security advisory is published. The default deadline is 90 days from the report, and it can be moved earlier or later by agreement.
- Credit in the advisory, if you want it.

## Supported versions

Until the first stable release, only the latest release receives security fixes.

## Out of scope

- **The scanners themselves:** vulnerabilities in OSV-Scanner, Betterleaks or zizmor, or in the databases they use. Please report those upstream. How patchit pins and runs them is in scope.
- **Scanner accuracy:** findings those scanners miss or get wrong, unless patchit causes it.
- **AI providers:** what a provider does with data the user chose to send.
- **A compromised machine:** attacks that need control of the user's machine already.
