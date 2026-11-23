<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="" width="64" height="64">
  </picture>
</p>

<h1 align="center">patchit</h1>

<p align="center"><strong>A local supply-chain scanner: what attackers are using comes first, with a fix prompt for your own coding agent.</strong></p>

> [!NOTE]
> **Not released yet.** v0.1 is built, but nothing is published: `npx patchit-cli` and the Docker image below won't work until the first release. Until then, [run it from source](CONTRIBUTING.md#build-and-run-it-from-source) with Node.js 24 and pnpm.

What it looks for, most urgent first:

1. **Malicious packages:** dependencies published to steal or do harm ([OSV](https://osv.dev) `MAL-` records).
2. **Exploited packages:** vulnerable versions that are being exploited now ([CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)), then those likely to be ([EPSS](https://www.first.org/epss/)).
3. **Leaked secrets** and **risky GitHub Actions workflows:** the tokens and unpinned actions that attackers use to get into a project and its releases.

![The ranked list of findings for a repository: a bar counting the open findings in each tier, then a malicious package first, a known exploited one, and two leaked secrets, each with Mark done and Fix](docs/images/findings.png)

## How it works

1. **Scan.** Add a GitHub repository or a folder on your computer. patchit runs [OSV-Scanner](https://github.com/google/osv-scanner) for packages, [Betterleaks](https://github.com/betterleaks/betterleaks) for secrets and [zizmor](https://docs.zizmor.sh/) for workflows, with its own settings, so a config planted in the repository can't hide a finding. Each scanner is a pinned release, checked by SHA-256 before every run.
2. **Rank.** It joins the latest KEV and EPSS data and puts what attackers are using first. Each finding says why it has its rank, and ranks move when the data does.
3. **Fix.** Each fix (one package upgrade, or one file) gets a prompt you paste into the coding agent you already use. Your agent changes the code, you review it, and "Rescan to verify" checks the result.

patchit is a small web app on your own computer:

- **Your code stays with you.** There's no patchit server, no account and no telemetry. [What leaves your machine](#what-leaves-your-machine) is short.
- **It never runs your project's code:** no installs, no builds, no scripts.
- **It never changes your code.** Your coding agent does that, from patchit's prompt.
- **AI is optional.** With your own key, patchit explains each fix in plain words; without one, everything else works the same.

## Contents

- [Quick start](#quick-start)
- [Using it](#using-it)
- [What leaves your machine](#what-leaves-your-machine)
- [Verifying a release](#verifying-a-release)
- [Known limits](#known-limits)
- [Credits and licences](#credits-and-licences)
- [More](#more)

## Quick start

Pick one: npx runs patchit straight on your computer; Docker keeps it and its scanners in a locked-down container. To build it yourself, see [Build and run it from source](CONTRIBUTING.md#build-and-run-it-from-source).

**Platforms:** Windows, macOS and Linux on x64 and Arm64, with glibc. zizmor has no Windows on Arm build, so workflows aren't checked there. Alpine and other musl systems aren't supported.

### npx

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npx patchit-cli
```

patchit prints a link with a token that is new each time it starts. Open it in your browser. patchit listens on `127.0.0.1:7824` only, so nothing else on your network can reach it.

- `--port <number>`: use another port, from 1024 to 65535. `PATCHIT_PORT` works too; `--port` wins.
- `--open`: open the link in your default browser. patchit hands the link, token included, to your system's opener (`explorer.exe`, `open` or `xdg-open`). On a shared Linux machine, other users can read it in the process list for as long as a browser it started keeps running, so leave `--open` off there.

On the first start, patchit downloads OSV-Scanner, Betterleaks and zizmor for your platform and checks each one against the SHA-256 pinned in the package. It prints a line for each, then "Scanners ready". This happens once.

patchit keeps its data here (set `PATCHIT_DATA_DIR` to an absolute path to use another folder):

| OS | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\patchit` |
| macOS | `~/Library/Application Support/patchit` |
| Linux | `$XDG_DATA_HOME/patchit`, or `~/.local/share/patchit` |

Your AI key and GitHub token go in your operating system's keychain (Windows Credential Manager, macOS Keychain, or Secret Service on Linux), never in the data folder.

### Docker

The image is `ghcr.io/bennygdev/patchit`. Always refer to it by digest: each release's notes give the digest. Then:

```sh
docker run --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:7824:7824 -v patchit-data:/data \
  ghcr.io/bennygdev/patchit@sha256:<digest from the release notes>
```

- **The link with its token is in the container's log.** In the foreground it prints in your terminal; with `-d`, read it with `docker logs <container>`.
- **To scan a folder on your computer,** mount it read-only at `/src`, for example `-v /path/to/project:/src:ro` before the image name. In Docker, patchit scans only `/src` and folders under it.
- **Another host port** needs the same port inside the container, because patchit checks the `Host` header: `-e PATCHIT_PORT=9000 -p 127.0.0.1:9000:9000`.
- **Keep `127.0.0.1:`** in `-p`. Without it, Docker publishes the port on every network interface.
- The scanners are inside the image, verified when it was built and again before every run. The image runs as a non-root user and keeps its state in the `patchit-data` volume.

With Compose, copy [`compose.yaml`](compose.yaml) from this repository. It has the same settings. Set `PATCHIT_DIGEST` to the digest's hex part (without `sha256:`), in the environment or in a `.env` file beside it, then:

```sh
docker compose up
```

**Keys in Docker** come from environment variables or Docker secrets, never the image:

| Key | Environment variable | Docker secret |
|---|---|---|
| Anthropic | `PATCHIT_ANTHROPIC_API_KEY` | `patchit_anthropic_api_key` |
| OpenAI | `PATCHIT_OPENAI_API_KEY` | `patchit_openai_api_key` |
| Gemini | `PATCHIT_GEMINI_API_KEY` | `patchit_gemini_api_key` |
| OpenAI-compatible | `PATCHIT_OPENAI_COMPATIBLE_API_KEY`, with `PATCHIT_OPENAI_COMPATIBLE_BASE_URL` | `patchit_openai_compatible_api_key` |
| GitHub | `PATCHIT_GITHUB_TOKEN` | `patchit_github_token` |

`compose.yaml` shows how to add a secret. A key you type into the app instead is kept in memory only, and is gone when the container stops. The same variables work with npx, and win over the keychain. patchit reads only these `PATCHIT_` names, never `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` and the like, so a key you exported for another tool is never used by surprise.

## Using it

### Add a repository

- **Scan a folder:** pick a project folder in the browser. Its files go only to patchit on your computer. `node_modules`, `.git`, `target`, `dist`, `build`, `vendor` and `.venv` folders are skipped without being read.
- **A local folder by path** (npx), or a folder under `/src` (Docker): scanned where it is. patchit never writes into it.
- **Connect GitHub (read-only):**
  - **A fine-grained token** with read-only access to Contents on the repositories you choose. Classic tokens work too, with a warning: they reach every repository your account can, often with write access.
  - **Sign in with a code** (GitHub's device flow) needs a GitHub App. The project hasn't registered one yet, so in v0.1 this works only with your own GitHub App's client ID, set in Settings. The app needs Contents and Metadata read-only, Device Flow on, and no webhooks.
  - Whoever owns a GitHub App can read the repositories it's installed on. A fine-grained token, or your own app, means you trust no one else with that.

### What a scan does

1. Brings the code in: a GitHub download of the exact commit, your picked folder, or the local folder as it is.
2. Runs the three scanners with patchit's own settings. Settings files and ignore comments in your repository are shown as "listed, not obeyed", so a planted config can't hide a finding. Findings an inline comment would have hidden go to their own "Suppressed in code" tab.
3. Joins the latest KEV and EPSS data, works out which findings are new, still there, back again or fixed, and ranks them.

Each scanner's row on the scan page ends **Done** with a count, **Not checked** with the reason (for example no workflows to check), or **Failed** with what to do. A failed scanner never makes earlier findings disappear: they stay, marked "Not checked in the latest scan".

- **Daily:** patchit refreshes KEV and EPSS once a day and re-scans your saved GitHub repositories and local folders daily while it's running. Ranks move with the new data even without a new scan.
- **Kept:** every scan is kept, with no limit. "Forget", in a repository's "…" menu on the Repositories page, deletes everything about it.
- **Secrets in git history:** "Scan with history", in a repository's "…" menu on the Repositories page and on its findings page, also runs Betterleaks over every past commit of a GitHub repository or a local git repository, so it finds secrets that were deleted but are still in every clone.
  - It needs git, says what it does before it starts, and covers that one scan: daily re-scans never include history.
  - On GitHub it includes pull-request branches, outside contributors' too.
  - For a local folder, git itself reads the repository to copy its history, so scan the history only of folders you trust, with git kept up to date.

### The ranked list

Open findings are sorted by tier first: malicious, then known exploited (KEV), then leaked secrets, then likely exploited (EPSS 5% or more), then everything else. Inside the first four tiers, the EPSS score and then the severity decide; in the last, severity comes first.

- **Why:** each finding says why it has its rank, and notes when the rank changed, for example "Moved up: added to KEV on 2026-11-19".
- **The tier bar** above the list counts the open findings in each tier: click a part of it to show only that tier.
- **Mark done:** the Open tab works as a to-do list. When you've fixed a finding, "Mark done" ticks it and greys it out. The next scan settles it: a finding it no longer sees moves to Fixed, and one it still finds says so, so you can check the fix or unmark it.
- **Ignores:** pick a reason (Not affected, False positive, Tolerable risk, Fix started, No time). Not affected and False positive need a comment. An ignore can lapse on a date or when a fix becomes available, and lapses by itself if the finding becomes malicious or known exploited.
- **New:** "New" marks a finding that wasn't in the last scan; a repository's first scan has nothing to compare with, so it says "First scan" instead. The Filter menu's "New since <date>" counts from a baseline: the first scan, until you pick another with "Count new from here" in the scans list on the findings page.

### Fix prompts

![A finding's details at the fix patchit worked out: the upgrade from the old version to the new one, the fix prompt, the warning to review the change, and the Download and Copy prompt buttons](docs/images/fix-prompt.png)

Every unit of fix (one package upgrade, or one file) gets one prompt that names every open finding in it. No AI is needed for the prompt: patchit works out the target version and the steps itself.

- **Copy or download it,** and paste it into the coding agent you already use: Claude Code, Codex, Copilot, Cursor or any other.
- **Copy all prompts,** on the Open tab, copies one text with every open unit in rank order, leaving out the ones you've marked done and are waiting on the next scan. Past 20 units or 120,000 characters, it opens the text in parts small enough to paste, to copy one at a time.
- **Rescan to verify** checks your agent's change. For a GitHub repository, push the change first.

The prompt quotes code, advisory text and any AI explanation in fenced data blocks, and tells your agent never to follow instructions inside them. That lowers the risk; it can't remove it (see [Known limits](#known-limits)). As the app says beside a package's prompt:

> Review the change and run your tests. Check that any new dependency name is exactly right: AI agents can suggest packages that don't exist, or look-alikes.

### AI explanations (optional)

![An AI explanation in a finding's details, in the dark theme: a summary, the risk for this finding, fix notes and the model's confidence](docs/images/ai-explanation.png)

With your own API key, patchit explains each unit of fix in plain words: what the risk is here, how likely it's exploitable, and what to watch for when fixing it. The scanners and the prompts work the same without it.

- **Providers:** Anthropic, OpenAI, Google Gemini, Ollama on your own computer, or any OpenAI-compatible server. Nothing is preselected: until you pick one, nothing is sent.
- **What's sent,** per unit of fix: finding IDs, severity, KEV and EPSS, package names and versions, advisory text, and about 40 lines around each secret or workflow finding. Never secret values, whole files, your keys or your GitHub token.
- **Redaction:** those lines go through Betterleaks first, and every line it flags is replaced. Email addresses, IP addresses and passwords in URLs are masked too. Redaction is pattern-based, so it can miss something.
- **Asked once:** before the first request to a provider, patchit shows you exactly what it will send and waits for your OK. "Ask again before sending" in Settings resets that.
- **Free tiers:** Gemini's free tier may use what's sent to improve Google's products, and people may read it. For it, and for OpenAI-compatible servers unless you say they don't train on input, patchit sends package names, versions and advisory text only, never lines of your code.
- **Local:** with [Ollama](https://ollama.com), nothing leaves your computer. In Docker, patchit reaches it at `host.docker.internal:11434`; on Linux that may need `--add-host=host.docker.internal:host-gateway`.
- **Automatic:** after each scan, patchit explains up to 50 units, highest rank first, one request at a time. It pauses at the provider's rate limits and never pays twice for the same input. "Explain automatically" in Settings turns it off; Explain on a finding still works.
- **The AI explains; it never decides.** Its text is shown as plain text and never changes a rank or a finding's state. If it thinks a finding is a false positive, the finding is labelled "Provisionally ignored" and stays open until you confirm or dismiss that.

### Export

Export, in the "…" menu on a repository's findings page, saves the findings as JSON, or as SARIF 2.1.0 for GitHub code scanning. Exports hold no secret values and no lines of code, and leave out a local folder's path.

### Settings

![Settings, Scanners and data: OSV-Scanner, Betterleaks and zizmor verified, git found, and the dates of the KEV and EPSS data](docs/images/scanner-health.png)

- **Scanners and data:** each scanner's pinned version and whether it's verified, and the age of the threat data.
- **Offline OSV mode** keeps package names on your computer: OSV-Scanner then matches against downloaded databases instead of asking OSV.dev (a JavaScript project downloads about 210 MB a day).
- **The rest:** the AI set-up, the daily schedule and the GitHub connection.

A repository's own settings live with it: its Daily switch is on the Repositories page, and its open findings per scan and median time to fix are on its findings page.

## What leaves your machine

Only this. [DESIGN §17](docs/DESIGN.md#17-the-network-allowlist) lists every host.

| What | To | When |
|---|---|---|
| Package names and versions; commit IDs of git submodules | OSV.dev | Scans and fix-target checks, in online mode (the default). Offline mode sends nothing |
| Nothing about your project | OSV's database bucket on Google Cloud Storage | Offline mode's database downloads |
| Your GitHub token, repository names, action names | GitHub | Signing in, listing repositories, downloading code, pinning actions |
| Nothing about your project | CISA, FIRST's EPSS host, GitHub release downloads | Daily threat data, scanner downloads |
| A redacted payload | The AI provider you chose | Only after you've seen and accepted it once |

There is no telemetry, no crash reporting and no update check. Statistics in the app are worked out from your own scan history and stay on your computer.

## Verifying a release

patchit's npm package and Docker image are built only in GitHub Actions, from a tag only the maintainer can create, and each carries a signed build attestation that says which workflow and commit built it. Each release's notes give these commands with its version, tag and image digest filled in. With the [GitHub CLI](https://cli.github.com), for version `<version>`:

```sh
npm pack patchit-cli@<version>
gh attestation verify patchit-cli-<version>.tgz --repo bennygdev/patchit \
  --cert-identity https://github.com/bennygdev/patchit/.github/workflows/release.yml@refs/tags/v<version> \
  --source-ref refs/tags/v<version> --deny-self-hosted-runners

gh attestation verify oci://ghcr.io/bennygdev/patchit@sha256:<digest> --repo bennygdev/patchit \
  --cert-identity https://github.com/bennygdev/patchit/.github/workflows/release.yml@refs/tags/v<version> \
  --source-ref refs/tags/v<version> --deny-self-hosted-runners
```

`--cert-identity` and `--source-ref` accept only the release workflow, run from that version's tag, so an attestation made by any other workflow or branch of the repository fails the check. `npm pack` fetches the file npm serves; the release's own copy of it, its `SHA256SUMS` and npm's integrity value are on the release page too.

The release workflow can only stage the npm package, through npm's trusted publishing: a version is published only when the maintainer approves it on npmjs.com with two-factor authentication, so a stolen GitHub account alone can't put a version on npm. Its page on npm shows its [provenance](https://docs.npmjs.com/generating-provenance-statements): the source commit and the workflow that built it. `npm view patchit-cli@<version> dist.integrity` prints the integrity in the release notes; the GitHub release is made only after npm serves that file.

The scanners get the same care. Each one is pinned in [`core/src/scanners/pins.json`](core/src/scanners/pins.json) by version, size and SHA-256 per platform. A new version is adopted only once it's at least 7 days old, its SHA-256 matches from two independent sources, and its signature or build provenance matches the exact workflow and tag that built it. patchit checks the SHA-256 again before every run, and refuses a scanner that has changed. [DESIGN §4](docs/DESIGN.md#4-scanners-install-and-verify) has the details.

## Known limits

- **Prompt injection can't be fully prevented.** A repository can hold text written to steer the AI explanation or your coding agent. patchit fences it off and tells the agent to treat it as data, but an agent may still follow it. Review your agent's diff before you commit it.
- **Redaction can miss a secret,** since it works by patterns. The preview before the first send is your chance to catch it.
- **"Not checked" next to Fixed findings:** if you delete a repository's last lockfile (or its last workflow), the next scan has nothing for that scanner to read. Its row says "Not checked: no lockfiles or manifests found", yet its earlier findings move to Fixed. Both are right: the scanner ran and finished, found nothing to check, so those findings really are gone. A scanner that failed or timed out is different: its earlier findings stay open.
- **Uploaded folders aren't re-scanned daily.** patchit deletes its copy after the scan, so to scan one again, use "Upload again" (or "Pick the folder again") and pick the same folder. Its ranks still move with new KEV and EPSS data.
- **In npx mode the scanners run with your user's rights,** as any program you install does. Docker keeps them in a container with no capabilities.
- **No Windows on Arm workflow checks, and no musl:** see [Platforms](#quick-start).
- **Docker on Linux:** the container runs as user 10001, so it can't read files in `/src` that only their owner may read (mode 600, for example a private `.env`).
- **Not in v0.1:** proxies, LAN access, notifications, ignores wider than one finding, and a CLI for CI. [DESIGN §19](docs/DESIGN.md#19-not-in-v01) has the full list.

The [threat model](docs/THREAT_MODEL.md) lists every risk that's left, in one place.

## Credits and licences

patchit is licensed under [Apache-2.0](LICENSE).

It stands on other people's work:

- [OSV-Scanner](https://github.com/google/osv-scanner) (Apache-2.0), [Betterleaks](https://github.com/betterleaks/betterleaks) (MIT) and [zizmor](https://github.com/zizmorcore/zizmor) (MIT): the scanners. patchit downloads their official releases; it doesn't change them. The Docker image ships them, so it also ships each one's licence, taken at the pinned release's tag, in `/opt/patchit/scanners/licences/` (from [`core/src/scanners/licences/`](core/src/scanners/licences/)).
- [OSV.dev](https://osv.dev): the vulnerability and malicious-package data. It gathers advisories from many sources, each under its own licence.
- EPSS scores by [FIRST](https://www.first.org/epss/), generated by Empirical Security.
- Known exploited vulnerabilities from [CISA](https://www.cisa.gov/known-exploited-vulnerabilities-catalog).
- The [SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/sarif-v2.1.0-errata01-os-complete.html) standard and its schema, by OASIS, which the export tests check against.

The npm package bundles its JavaScript dependencies. Each one, with its version and licence text, is listed in `dist/THIRD-PARTY-NOTICES.txt` inside the package (and the image).

## More

- [Design](docs/DESIGN.md): how patchit works, section by section. It's the contract the code is built from.
- [Threat model](docs/THREAT_MODEL.md): what patchit defends against, and what's left.
- [Contributing](CONTRIBUTING.md): issues are welcome now, and pull requests open after v0.1.
- [Security policy](.github/SECURITY.md): report a vulnerability privately.
