# What leaves your machine

Only this. [DESIGN §17](../DESIGN.md#17-the-network-allowlist) lists every host.

| What | To | When |
|---|---|---|
| Package names and versions; commit IDs of git submodules | OSV.dev | Scans and fix-target checks, in online mode (the default). Offline mode sends nothing |
| Nothing about your project | OSV's database bucket on Google Cloud Storage | Offline mode's database downloads |
| Your GitHub token, repository names, action names | GitHub | Signing in, listing repositories, downloading code, pinning actions |
| Nothing about your project | CISA, FIRST's EPSS host, GitHub release downloads | Daily threat data, scanner downloads |
| A redacted payload | The AI provider you chose | Only after you've seen and accepted it once |

There is no telemetry, no crash reporting and no update check. Statistics in the app are worked out from your own scan history and stay on your computer.

[AI explanations](usage.md#ai-explanations-optional) says what the redacted payload holds.
