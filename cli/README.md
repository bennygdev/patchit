# patchit

patchit checks a code repository for supply-chain attacks and the weaknesses they use: malicious packages first, then exploited ones (CISA KEV, then EPSS), then leaked secrets and risky GitHub Actions workflows. It runs on your own computer as a local web app, wraps three pinned and verified scanners (OSV-Scanner, Betterleaks and zizmor), ranks what they find into a list you mark done as you fix it, and writes fix prompts for the coding agent you already use. It never runs your project's code, and there's no account and no telemetry.

## Quick start

```sh
npx patchit-cli
```

- It needs Node.js 24 or newer.
- It prints a link with a token that is new each time it starts: open it in your browser. patchit listens on `127.0.0.1:7824` only.
- On the first start it downloads the three scanners for your platform and checks each one against the SHA-256 pinned in this package. This happens once.
- `--port <number>` uses another port (or set `PATCHIT_PORT`); `--open` opens the link in your default browser (on a shared Linux machine, other users can read the link in the process list while that browser runs, so leave it off there).
- Data lives in your OS's app-data folder (`%LOCALAPPDATA%\patchit` on Windows, `~/Library/Application Support/patchit` on macOS, `$XDG_DATA_HOME/patchit` or `~/.local/share/patchit` on Linux), or in `PATCHIT_DATA_DIR`. Keys go in your OS keychain.

## Verify the package

It's built only in GitHub Actions, with a signed build attestation. With the GitHub CLI, as each release's notes show:

```sh
npm pack patchit-cli@<version>
gh attestation verify patchit-cli-<version>.tgz --repo bennygdev/patchit \
  --cert-identity https://github.com/bennygdev/patchit/.github/workflows/release.yml@refs/tags/v<version> \
  --source-ref refs/tags/v<version> --deny-self-hosted-runners
```

## More

Everything else, including the Docker image, AI explanations and what leaves your machine, is in the [README on GitHub](https://github.com/bennygdev/patchit#readme).

Licensed under Apache-2.0. The bundled third-party packages, with their versions and licences, are listed in `dist/THIRD-PARTY-NOTICES.txt`.
