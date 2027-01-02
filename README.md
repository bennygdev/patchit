<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="" width="64" height="64">
  </picture>
</p>

<h1 align="center">patchit</h1>

<p align="center"><strong>A local supply-chain scanner: what attackers are using comes first, with a fix prompt for your own coding agent.</strong></p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-3f3f46?style=flat-square"></a>
  <a href="https://nodejs.org"><img alt="Node.js 24 or later" src="https://img.shields.io/badge/node-%E2%89%A5%2024-3f3f46?style=flat-square"></a>
  <a href="docs/guides/installation.md#platforms"><img alt="Windows, macOS and Linux" src="https://img.shields.io/badge/runs_on-Windows_%7C_macOS_%7C_Linux-3f3f46?style=flat-square"></a>
</p>

---

patchit is a small web app that runs on your own computer. It checks a GitHub repository or a local folder for malicious and exploited packages, leaked secrets and risky workflows.

> [!NOTE]
> **Not released yet.** Version 0.1 is built, but `npx patchit-cli` and the Docker image won't work until the first release. Until then, [run it from source](CONTRIBUTING.md#build-and-run-it-from-source).

![The ranked list of findings for a repository: a bar counting the open findings in each tier, then a malicious package first, a known exploited one, and two leaked secrets, each with Mark done and Fix](docs/images/findings.png)

## Features

- **Malicious packages**: Finds dependencies that were published to steal or do harm.
- **Exploited packages**: Puts versions that are being exploited now above those that are only likely to be.
- **Leaked secrets**: Checks your files, and every past commit when you ask for it.
- **Risky workflows**: Flags GitHub Actions that attackers could use to get into your project.
- **Fix prompts**: Writes one prompt for each upgrade or file, for Claude Code, Codex, Copilot, Cursor or any other agent.
- **Daily re-scans**: Checks your saved repositories against new threat data once a day while it's running.
- **AI explanations**: Explains a fix in plain words, if you add your own key or a local model.

## How it works

1. **Scan**: patchit runs [OSV-Scanner](https://github.com/google/osv-scanner) for packages, [Betterleaks](https://github.com/betterleaks/betterleaks) for secrets and [zizmor](https://docs.zizmor.sh/) for workflows. It uses its own settings, so a config planted in the repository can't hide a finding.
2. **Rank**: It adds the latest data on what is being exploited ([CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)) and what is likely to be ([EPSS](https://www.first.org/epss/)). Each finding says why it has its rank.
3. **Fix**: You paste the prompt into your coding agent and review its change. "Rescan to verify" checks the result.

patchit never runs your project's code and never changes it.

## Installation

| With | You need | Run |
| --- | --- | --- |
| npx | [Node.js](https://nodejs.org) 24 or later | `npx patchit-cli` |
| Docker | Docker | The [`docker run` command](docs/guides/installation.md#docker) with the release's digest |
| Source | Node.js 24 and pnpm | The steps in [Contributing](CONTRIBUTING.md#build-and-run-it-from-source) |

patchit prints a link with a new token each time it starts. Open it in your browser and add a repository. Nothing else on your network can reach it.

## What leaves your machine

There is no patchit server, no account and no telemetry. Package names and versions go to [OSV.dev](https://osv.dev) for the scan, unless you turn on offline mode. Lines of your code go out only for AI explanations: patchit redacts the secrets it finds, shows you what it will send, and asks once before the first time. [The full list](docs/guides/privacy.md) covers every case.

## Documentation

- [Installation](docs/guides/installation.md): npx, Docker, platforms and keys
- [Usage](docs/guides/usage.md): every screen, and the known limits
- [What leaves your machine](docs/guides/privacy.md)
- [Verifying a release](docs/guides/verifying-a-release.md)
- [Design](docs/DESIGN.md) and [threat model](docs/THREAT_MODEL.md)
- [Contributing](CONTRIBUTING.md): issues are welcome now, and pull requests open after v0.1
- [Security policy](.github/SECURITY.md)

## Credits

patchit stands on other people's work:

- [OSV-Scanner](https://github.com/google/osv-scanner) (Apache-2.0), [Betterleaks](https://github.com/betterleaks/betterleaks) (MIT) and [zizmor](https://github.com/zizmorcore/zizmor) (MIT): the scanners. patchit downloads their official releases and doesn't change them. The Docker image ships them with [their licences](core/src/scanners/licences/), in `/opt/patchit/scanners/licences/`.
- [OSV.dev](https://osv.dev): the vulnerability and malicious-package data. It gathers advisories from many sources, each under its own licence.
- EPSS scores by [FIRST](https://www.first.org/epss/), generated by Empirical Security.
- Known exploited vulnerabilities from [CISA](https://www.cisa.gov/known-exploited-vulnerabilities-catalog).
- The [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/sarif-v2.1.0-errata01-os-complete.html) standard and its schema, by OASIS, which the export tests check against.

The npm package bundles its JavaScript dependencies. Each one, with its version and licence text, is listed in `dist/THIRD-PARTY-NOTICES.txt` inside the package (and the image).

## Licence

Licensed under the [Apache License 2.0](LICENSE).
