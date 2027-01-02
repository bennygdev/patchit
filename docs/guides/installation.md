# Installation

> [!NOTE]
> Nothing is published yet, so npx and the Docker image won't work until the first release. Until then, [run patchit from source](../../CONTRIBUTING.md#build-and-run-it-from-source).

Pick one:

- [npx](#npx) runs patchit straight on your computer.
- [Docker](#docker) keeps patchit and its scanners in a locked-down container.

## Platforms

Windows, macOS and Linux on x64 and Arm64, with glibc. zizmor has no Windows on Arm build, so workflows aren't checked there. Alpine and other musl systems aren't supported.

## npx

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npx patchit-cli
```

patchit prints a link with a token that is new each time it starts. Open it in your browser. patchit listens on `127.0.0.1:7824` only, so nothing else on your network can reach it.

- `--port <number>`: use another port, from 1024 to 65535. `PATCHIT_PORT` works too; `--port` wins.
- `--open`: open the link in your default browser. patchit hands the link, token included, to your system's opener (`explorer.exe`, `open` or `xdg-open`). On a shared Linux machine, other users can read it in the process list for as long as a browser it started keeps running, so leave `--open` off there.

On the first start, patchit downloads OSV-Scanner, Betterleaks and zizmor for your platform and checks each one against the SHA-256 pinned in the package. It prints a line for each, then "Scanners ready". This happens once.

## Where patchit keeps its data

With npx, patchit keeps its data here (set `PATCHIT_DATA_DIR` to an absolute path to use another folder):

| OS | Data folder |
|---|---|
| Windows | `%LOCALAPPDATA%\patchit` |
| macOS | `~/Library/Application Support/patchit` |
| Linux | `$XDG_DATA_HOME/patchit`, or `~/.local/share/patchit` |

Your AI key and GitHub token go in your operating system's keychain (Windows Credential Manager, macOS Keychain, or Secret Service on Linux), never in the data folder.

## Docker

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

With Compose, copy [`compose.yaml`](../../compose.yaml) from this repository. It has the same settings. Set `PATCHIT_DIGEST` to the digest's hex part (without `sha256:`), in the environment or in a `.env` file beside it, then:

```sh
docker compose up
```

## Keys in Docker

Keys come from environment variables or Docker secrets, never the image:

| Key | Environment variable | Docker secret |
|---|---|---|
| Anthropic | `PATCHIT_ANTHROPIC_API_KEY` | `patchit_anthropic_api_key` |
| OpenAI | `PATCHIT_OPENAI_API_KEY` | `patchit_openai_api_key` |
| Gemini | `PATCHIT_GEMINI_API_KEY` | `patchit_gemini_api_key` |
| OpenAI-compatible | `PATCHIT_OPENAI_COMPATIBLE_API_KEY`, with `PATCHIT_OPENAI_COMPATIBLE_BASE_URL` | `patchit_openai_compatible_api_key` |
| GitHub | `PATCHIT_GITHUB_TOKEN` | `patchit_github_token` |

`compose.yaml` shows how to add a secret. A key you type into the app instead is kept in memory only, and is gone when the container stops. The same variables work with npx, and win over the keychain. patchit reads only these `PATCHIT_` names, never `ANTHROPIC_API_KEY`, `GITHUB_TOKEN` and the like, so a key you exported for another tool is never used by surprise.
