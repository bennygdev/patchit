# Security policy

patchit is a security tool that runs on your own computer, reads untrusted code, holds your API keys and GitHub token, and writes prompts that a coding agent acts on. Flaws in any of that matter to us. Nothing in it has been reviewed or audited outside the project yet.

## Reporting a vulnerability

Report vulnerabilities privately through GitHub: open the repository's **Security** tab and click **Report a vulnerability**. Please don't open a public issue, pull request or discussion.

In scope, including flaws in the [design](../docs/DESIGN.md) that the code faithfully follows:

- **patchit's own releases:** anything that could get untrusted code into the `patchit-cli` npm package or the `ghcr.io/bennygdev/patchit` image, or let a release pass the checks in [Verifying a release](#verifying-a-release) when it wasn't built by patchit's release workflow, or reach npm without the maintainer's approval. That includes the build, the release workflow, the bundled dependencies and the image's base.
- **Scanner supply chain:** flaws in how patchit pins, downloads, verifies and runs OSV-Scanner, Betterleaks and zizmor.
- **Prompt injection:** content in a scanned repository, or in an advisory, that steers the AI explanation, breaks out of the fix prompt's data blocks, or gets the coding agent the user pastes the prompt into to do something the prompt didn't ask for.
- **Keys and tokens:** anything that reads an API key or GitHub token back to the browser, writes one to disk, logs it, or sends it to any host other than its own provider.
- **Leaks:** anything that sends code, secrets or other data anywhere [What leaves your machine](../docs/guides/privacy.md) doesn't list, or sends a secret value unredacted.
- **The localhost server:** another web page, another local user or another process using patchit's API without the launch token or session, including DNS rebinding, cross-site requests and cookie tricks.
- **Running the scanned code:** anything that makes patchit, a scanner or git run code from a scanned project, or write outside its own folders.
- **Hidden findings:** a scanned repository hiding findings from patchit, or making a failed scan look clean.

A useful report includes:

- the affected component, version or commit, and platform, and whether you ran it with npx or Docker;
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

## Verifying a release

The npm package and the image are built only in GitHub Actions, from a tag only the maintainer can create, and carry signed build attestations. The workflow only stages the npm package; it goes live when the maintainer approves it on npmjs.com with two-factor authentication. Check them with the [GitHub CLI](https://cli.github.com), as each release's notes show with the values filled in:

```sh
npm pack patchit-cli@<version>
gh attestation verify patchit-cli-<version>.tgz --repo bennygdev/patchit \
  --cert-identity https://github.com/bennygdev/patchit/.github/workflows/release.yml@refs/tags/v<version> \
  --source-ref refs/tags/v<version> --deny-self-hosted-runners

gh attestation verify oci://ghcr.io/bennygdev/patchit@sha256:<digest> --repo bennygdev/patchit \
  --cert-identity https://github.com/bennygdev/patchit/.github/workflows/release.yml@refs/tags/v<version> \
  --source-ref refs/tags/v<version> --deny-self-hosted-runners
```

Always run the image by digest, from the release notes. If a check fails, don't run that release, and report it as above.

## Out of scope

- **The scanners themselves:** vulnerabilities in OSV-Scanner, Betterleaks or zizmor, or in the databases they use. Please report those upstream. How patchit pins and runs them is in scope.
- **Scanner accuracy:** findings those scanners miss or get wrong, unless patchit causes it.
- **AI providers:** what a provider does with data the user chose to send.
- **The coding agent's own behaviour,** beyond what a fix prompt causes: report it to the agent's maker.
- **A compromised machine:** attacks that need control of the user's machine or account already, such as malware running as the user.
- **Known residual risks** listed in the [threat model](../docs/THREAT_MODEL.md#5-residual-risks-in-one-list), unless you find a way to make one worse than it says.
