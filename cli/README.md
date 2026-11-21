# patchit

patchit scans a code repository for malicious and vulnerable packages, leaked secrets and unsafe GitHub Actions workflows. It runs on your own machine as a local web app, wraps three pinned and verified scanners (OSV-Scanner, Betterleaks and zizmor), ranks what they find, and writes fix prompts for your own coding agent.

```sh
npx patchit-cli
```

It needs Node.js 24 or newer. On first start it downloads the three scanners for your platform and checks each one against the SHA-256 pinned in the package. Then it prints a link with a one-time token: open it in your browser. patchit listens on `127.0.0.1:7824` only.

Options:

- `--port <number>`: another port (or set `PATCHIT_PORT`).
- `--open`: open the link in your default browser.

Data lives in your OS app-data folder (`%LOCALAPPDATA%\patchit` on Windows), or in `PATCHIT_DATA_DIR`. There is no telemetry.

Everything else, including the Docker image, is in the [README on GitHub](https://github.com/bennygdev/patchit#readme). Licensed under Apache-2.0; the bundled third-party packages and their licences are listed in `dist/THIRD-PARTY-NOTICES.txt`.
