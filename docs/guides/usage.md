# Usage

- [Add a repository](#add-a-repository)
- [What a scan does](#what-a-scan-does)
- [The ranked list](#the-ranked-list)
- [Fix prompts](#fix-prompts)
- [AI explanations](#ai-explanations-optional)
- [Export](#export)
- [Settings](#settings)
- [Known limits](#known-limits)

## Add a repository

- **Scan a folder:** pick a project folder in the browser. Its files go only to patchit on your computer. `node_modules`, `.git`, `target`, `dist`, `build`, `vendor` and `.venv` folders are skipped without being read.
- **A local folder by path** (npx), or a folder under `/src` (Docker): scanned where it is. patchit never writes into it.
- **Connect GitHub (read-only):**
  - **A fine-grained token** with read-only access to Contents on the repositories you choose. Classic tokens work too, with a warning: they reach every repository your account can, often with write access.
  - **Sign in with a code** (GitHub's device flow) needs a GitHub App. The project hasn't registered one yet, so in v0.1 this works only with your own GitHub App's client ID, set in Settings. The app needs Contents and Metadata read-only, Device Flow on, and no webhooks.
  - Whoever owns a GitHub App can read the repositories it's installed on. A fine-grained token, or your own app, means you trust no one else with that.

## What a scan does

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

## The ranked list

Open findings are sorted by tier first: malicious, then known exploited (KEV), then leaked secrets, then likely exploited (EPSS 5% or more), then everything else. Inside the first four tiers, the EPSS score and then the severity decide; in the last, severity comes first.

- **Why:** each finding says why it has its rank, and notes when the rank changed, for example "Moved up: added to KEV on 2026-11-19".
- **The tier bar** above the list counts the open findings in each tier: click a part of it to show only that tier.
- **Mark done:** the Open tab works as a to-do list. When you've fixed a finding, "Mark done" ticks it and greys it out. The next scan settles it: a finding it no longer sees moves to Fixed, and one it still finds says so, so you can check the fix or unmark it.
- **Ignores:** pick a reason (Not affected, False positive, Tolerable risk, Fix started, No time). Not affected and False positive need a comment. An ignore can lapse on a date or when a fix becomes available, and lapses by itself if the finding becomes malicious or known exploited.
- **New:** "New" marks a finding that wasn't in the last scan; a repository's first scan has nothing to compare with, so it says "First scan" instead. The Filter menu's "New since <date>" counts from a baseline: the first scan, until you pick another with "Count new from here" in the scans list on the findings page.

## Fix prompts

![A finding's details at the fix patchit worked out: the upgrade from the old version to the new one, the fix prompt, the warning to review the change, and the Download and Copy prompt buttons](../images/fix-prompt.png)

Every unit of fix (one package upgrade, or one file) gets one prompt that names every open finding in it. No AI is needed for the prompt: patchit works out the target version and the steps itself.

- **Copy or download it,** and paste it into the coding agent you already use: Claude Code, Codex, Copilot, Cursor or any other.
- **Copy all prompts,** on the Open tab, copies one text with every open unit in rank order, leaving out the ones you've marked done and are waiting on the next scan. Past 20 units or 120,000 characters, it opens the text in parts small enough to paste, to copy one at a time.
- **Rescan to verify** checks your agent's change. For a GitHub repository, push the change first.

The prompt quotes code, advisory text and any AI explanation in fenced data blocks, and tells your agent never to follow instructions inside them. That lowers the risk; it can't remove it (see [Known limits](#known-limits)). As the app says beside a package's prompt:

> Review the change and run your tests. Check that any new dependency name is exactly right: AI agents can suggest packages that don't exist, or look-alikes.

## AI explanations (optional)

![An AI explanation in a finding's details, in the dark theme: a summary, the risk for this finding, fix notes and the model's confidence](../images/ai-explanation.png)

With your own API key, patchit explains each unit of fix in plain words: what the risk is here, how likely it's exploitable, and what to watch for when fixing it. The scanners and the prompts work the same without it.

- **Providers:** Anthropic, OpenAI, Google Gemini, Ollama on your own computer, or any OpenAI-compatible server. Nothing is preselected: until you pick one, nothing is sent.
- **What's sent,** per unit of fix: finding IDs, severity, KEV and EPSS, package names and versions, advisory text, and about 40 lines around each secret or workflow finding. Never secret values, whole files, your keys or your GitHub token.
- **Redaction:** those lines go through Betterleaks first, and every line it flags is replaced. Email addresses, IP addresses and passwords in URLs are masked too. Redaction is pattern-based, so it can miss something.
- **Asked once:** before the first request to a provider, patchit shows you exactly what it will send and waits for your OK. "Ask again before sending" in Settings resets that.
- **Free tiers:** Gemini's free tier may use what's sent to improve Google's products, and people may read it. For it, and for OpenAI-compatible servers unless you say they don't train on input, patchit sends package names, versions and advisory text only, never lines of your code.
- **Local:** with [Ollama](https://ollama.com), nothing leaves your computer. In Docker, patchit reaches it at `host.docker.internal:11434`; on Linux that may need `--add-host=host.docker.internal:host-gateway`.
- **Automatic:** after each scan, patchit explains up to 50 units, highest rank first, one request at a time. It pauses at the provider's rate limits and never pays twice for the same input. "Explain automatically" in Settings turns it off; Explain on a finding still works.
- **The AI explains; it never decides.** Its text is shown as plain text and never changes a rank or a finding's state. If it thinks a finding is a false positive, the finding is labelled "Provisionally ignored" and stays open until you confirm or dismiss that.

## Export

Export, in the "…" menu on a repository's findings page, saves the findings as JSON, or as SARIF 2.1.0 for GitHub code scanning. Exports hold no secret values and no lines of code, and leave out a local folder's path.

## Settings

![Settings, Scanners and data: OSV-Scanner, Betterleaks and zizmor verified, git found, and the dates of the KEV and EPSS data](../images/scanner-health.png)

- **Scanners and data:** each scanner's pinned version and whether it's verified, and the age of the threat data.
- **Offline OSV mode** keeps package names on your computer: OSV-Scanner then matches against downloaded databases instead of asking OSV.dev (a JavaScript project downloads about 210 MB a day).
- **The rest:** the AI set-up, the daily schedule and the GitHub connection.

A repository's own settings live with it: its Daily switch is on the Repositories page, and its open findings per scan and median time to fix are on its findings page.

## Known limits

- **Prompt injection can't be fully prevented.** A repository can hold text written to steer the AI explanation or your coding agent. patchit fences it off and tells the agent to treat it as data, but an agent may still follow it. Review your agent's diff before you commit it.
- **Redaction can miss a secret,** since it works by patterns. The preview before the first send is your chance to catch it.
- **"Not checked" next to Fixed findings:** if you delete a repository's last lockfile (or its last workflow), the next scan has nothing for that scanner to read. Its row says "Not checked: no lockfiles or manifests found", yet its earlier findings move to Fixed. Both are right: the scanner ran and finished, found nothing to check, so those findings really are gone. A scanner that failed or timed out is different: its earlier findings stay open.
- **Uploaded folders aren't re-scanned daily.** patchit deletes its copy after the scan, so to scan one again, use "Upload again" (or "Pick the folder again") and pick the same folder. Its ranks still move with new KEV and EPSS data.
- **In npx mode the scanners run with your user's rights,** as any program you install does. Docker keeps them in a container with no capabilities.
- **No Windows on Arm workflow checks, and no musl:** see [Platforms](installation.md#platforms).
- **Docker on Linux:** the container runs as user 10001, so it can't read files in `/src` that only their owner may read (mode 600, for example a private `.env`).
- **Not in v0.1:** proxies, LAN access, notifications, ignores wider than one finding, and a CLI for CI. [DESIGN §19](../DESIGN.md#19-not-in-v01) has the full list.

The [threat model](../THREAT_MODEL.md) lists every risk that's left, in one place.
