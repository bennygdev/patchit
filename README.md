# patchit

Find known vulnerabilities and leaked secrets in your code, then get a ready-made prompt to fix them with the AI coding agent you already use.

> [!WARNING]
> **Early design.** There's no code to run yet. This README describes the plan, and it may change.

## What it will do

- **Scan** a GitHub repository you pick, or a folder on your computer.
- **Use proven open-source scanners** instead of detection of its own:
  - [OSV-Scanner](https://github.com/google/osv-scanner) for vulnerable packages;
  - [Betterleaks](https://github.com/betterleaks/betterleaks) for leaked keys and passwords;
  - [zizmor](https://github.com/zizmorcore/zizmor) for unsafe GitHub Actions workflows.
- **Rank what matters first:**
  - malicious packages;
  - then known exploited ([CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog));
  - then leaked secrets;
  - then likely to be exploited ([EPSS](https://www.first.org/epss/));
  - then severity.
- **Stay up to date:** threat data refreshes daily, and saved repositories are re-scanned against it.
- **Explain each finding** with your own AI key: Gemini, OpenAI, Anthropic, or a local model through Ollama.
- **Write a fix prompt** for a finding or a batch, to paste into ChatGPT, Claude or your coding agent.
  - patchit never changes your code itself.
- **Export** JSON and SARIF, keep a baseline, and record ignores with a reason.

## How it will work

- **It runs on your machine.** One Docker command (or `npx`) starts it, then you open it in your browser on `localhost`.
  - There is no patchit server and no account.
- **Your code stays with you.** Only three things leave your machine:
  - the GitHub download, which comes to you;
  - package names and versions, sent to [OSV.dev](https://osv.dev) (nothing at all in offline mode);
  - small, redacted snippets, sent to the AI provider you choose. patchit shows you exactly what it will send before the first request to each provider, and waits for your OK.
- **Keys stay out of the browser.** Your AI key and GitHub access live in your operating system's keychain, or in an env file under Docker.
- **GitHub access is read-only:** a GitHub App that can only read the contents of the repositories you select, or a fine-grained token if you prefer.
  - The App's owner could read the repositories it's installed on, as with any GitHub App. A fine-grained token, or your own app, avoids trusting them.
- **It never runs your project's code:** no installs, no builds, no scripts.
- **Scanners are pinned.** Each one is a fixed version, checked against a SHA-256 before it runs. A new version is adopted only once it's at least 7 days old and its signature or build provenance checks out against the exact workflow that built it.
- **The scanned repository isn't trusted:**
  - patchit runs every scanner with its own configuration;
  - it shows you any scanner config or inline ignore comments it found, instead of letting them hide findings.
- **Fix prompts treat repository content as data:**
  - code, advisory text and the AI's explanation are quoted in fenced blocks;
  - the prompt tells your agent never to follow instructions inside them.

### About free AI tiers

Some providers' free tiers may use what you send to improve their products, and people may read it. patchit shows the provider's data terms before the first request and sends as little as it can. For private code, prefer a paid tier or a local model.

## Contributing

Issues are welcome now, and pull requests open after v0.1. See the [contributing guide](CONTRIBUTING.md).

## Security

To report a vulnerability, see the [security policy](.github/SECURITY.md).

## Licence

[Apache-2.0](LICENSE).
