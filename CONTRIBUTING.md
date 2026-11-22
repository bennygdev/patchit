# Contributing to patchit

Thanks for wanting to help. This guide says how to help now, how to build and run patchit from source, and how the code is written.

## How contributions work today

- **Issues are welcome now:** bugs, ideas, and questions about the design. Use the [bug](https://github.com/bennygdev/patchit/issues/new?template=bug.yml) or [feature](https://github.com/bennygdev/patchit/issues/new?template=feature.yml) form.
- **Pull requests open after v0.1.** Until then the code moves too fast to review outside changes. Open an issue instead, and it can become a pull request later.
- **Security problems never go in an issue.** Report them privately, as the [security policy](.github/SECURITY.md) explains.

## Keep secrets and private code out

Issues, pull requests, commits and logs are public. Never paste into them:

- real API keys, GitHub tokens, passwords or other secrets, even revoked ones;
- code you don't have the right to share, or code from a private repository;
- real scan findings from a project. They can point attackers at a weakness that isn't fixed yet.

Use fake or redacted output instead: replace secrets with `REDACTED`, and package names, paths and URLs with made-up ones that still show the problem. If you paste a real secret by mistake, revoke it first, then edit the post.

## Sign your commits (DCO)

patchit uses the [Developer Certificate of Origin 1.1](https://developercertificate.org/) (DCO). There's no CLA. Contributions come in under the [Apache-2.0](LICENSE) licence, as its section 5 says.

By signing off, you certify the DCO for that commit: in short, that you wrote it, or have the right to submit it under the project's open-source licence, and that you understand the contribution and your sign-off are public and kept indefinitely. Read the full text before your first sign-off.

Sign off every commit with `-s`:

```sh
git commit -s -m "Fix the rank order for malicious packages"
```

This adds a line with the name and email from your git config:

```text
Signed-off-by: Your Name <you@example.com>
```

Forgot one? `git commit --amend -s` fixes the last commit, and `git rebase --signoff main` fixes every commit on your branch.

## Build and run it from source

You need Node.js 24 or later and pnpm (the version in `package.json`'s `packageManager`, which Corepack can install). The workspace has four parts: `core` (the scanning engine), `server` (the local web server), `web` (the browser app) and `cli` (the npm package).

```sh
pnpm install --frozen-lockfile
```

### The app, from the TypeScript sources

```sh
pnpm --filter @patchit/web build
PATCHIT_DATA_DIR=/tmp/patchit-dev pnpm --filter @patchit/server start --port 7830
```

It prints a link with its token: open it. Use a data folder of its own, as above, so your real one isn't touched (in PowerShell, set `$env:PATCHIT_DATA_DIR` first; it must be an absolute path). Run from source, patchit doesn't download the scanners at start-up: the first scan does, or "Reinstall scanners" in Settings. The server reads `web/dist` once when it starts, so restart it after a web build. Keys you set while testing go in your real OS keychain, under the service `patchit`: delete them afterwards in Settings.

For work on the screens alone, `pnpm --filter @patchit/web dev --mode fake` serves the web app on port 5280 with made-up data and no server. Its "Prototype" button switches between states a real run reaches on its own. The fake data is never part of a real build.

### The npm package

```sh
pnpm --filter patchit-cli build
cd cli
pnpm pack
```

`build` bundles the server, `core`, the web app and every pure-JavaScript dependency into `cli/dist/`, with the scanner pins and `THIRD-PARTY-NOTICES.txt`. The build fails if a bundled package's licence can't be found or isn't on the allowed list. `pnpm pack` writes `cli/patchit-cli-<version>.tgz`, the same file the release publishes. To try it, run `npx --yes file:<absolute path to the .tgz>` from an empty folder (or install the tarball there and run `npx patchit`), with `PATCHIT_DATA_DIR` set to a folder of its own. Keep the `file:`: given a bare path to the `.tgz`, npx runs that path as a command instead of installing it, and on Windows that opens the archive.

### The Docker image

The image is built from the packed npm tarball, so build and pack it first, as above. Then, from the repository root:

```sh
docker build -t patchit:local .
docker run --rm --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:7824:7824 -v patchit-dev-data:/data patchit:local
```

The build downloads the scanners for the image's platform and checks them against the pins, as patchit itself does. Remove the volume afterwards with `docker volume rm patchit-dev-data`.

### Releases

Releases are cut only by the maintainer: a `v*` tag, which only the maintainer can create, starts the release workflow in GitHub Actions. It builds the npm package and the image, attests both, pushes the image to GHCR and stages the npm package through npm's trusted publishing. The npm version goes live only when the maintainer approves it on npmjs.com with two-factor authentication; the GitHub release follows once npm serves the built file. Nothing is built or published from anyone's own computer, apart from the code-free `0.0.0` placeholder that reserves the package name, and no pull request can publish.

## Code conventions

The [design](docs/DESIGN.md) and the [threat model](docs/THREAT_MODEL.md) are the contract. The rules below are how code meets them.

### Structure

- **Small, focused files.** One job per module; about 300 lines is a sign to split. Pages and routes stay thin.
- **No placeholder or speculative files.** Refactor as part of the change that needs it.

### TypeScript

- **Strict,** as `tsconfig.base.json` sets it (`noUncheckedIndexedAccess` included). No `any`, no non-null `!`: narrow instead.
- **ESM only,** with `node:` prefixes for built-ins.
- **Named exports only,** and no barrel files (no `index.ts` that re-exports a folder).
- **`core` is imported by subpath:** `@patchit/core/findings/rank`, never the package root. Only `web` uses the `@/` alias.

### Boundaries and errors

- **zod at every edge:** HTTP input, files read back from disk, scanner output, AI provider responses and GitHub responses. Inside, use plain typed values.
- **Expected failures are typed results** the caller must handle: a missing database, a 404, a cancelled scan. Throw only for bugs.
- **Error messages** are plain, say what to do next, and never contain a token, key or secret.

### Side effects

- **Inject `fetch`, `spawn`, the clock and the file system root,** so tests run fast and offline.
- **Network:** every request goes through the allowlisted client in the design. Calling a new host is a design change, discussed in an issue first.
- **Processes:** `spawn` with `shell: false` and an argument array. Never `exec`, and never a command built from strings.
- **Paths:** resolve them, then check they stay inside the scan folder. Temp folders come from `fs.mkdtemp` under `os.tmpdir()` and are removed in `finally`.

### The scanned project is untrusted

- **Never run a scanned project's code:** no installs, builds, scripts or git hooks. Scanner options that would run it stay off.
- **Repository content is data,** never instructions: code, file names, configs and advisories can't pick a path outside the scan folder or change patchit's scanner configs.
- **Secrets stay redacted** everywhere: findings, logs, prompts, SARIF and error messages.

### The web app

- **The shell is shadcn/ui on Base UI** (sidebar, buttons, fields, dialogs, menus) in its neutral palette. The findings use patchit's own components in `web/src/components/`: the triage tag, the triage line, the EPSS gauge, the CVSS ladder and the rest.
- **Colour means a rank tier and nothing else.** The tier colours are CSS variables in `web/src/index.css`, and every tier also has its glyph and its word, so it reads without colour.
- **No inline scripts or styles:** the CSP blocks them ([DESIGN §13.6](docs/DESIGN.md#136-csp-and-headers)). Use Tailwind classes and those variables.
- **Both themes and both widths:** check a change in light and dark, on a wide screen and at 375 px.

### Comments

- **One line each,** at most 100 characters, before a section or a tricky block. Two lines only for a security or correctness rule.
- **Only what the name can't say:** which rule the code implements, a surprising fact about a scanner or service, a security reason.
- **No comment that restates a name or signature,** and no doc block on every export.
- **Pointers go to committed docs only,** for example `// DESIGN.md, scanner run rules`.

### Tests

- **`node --test`,** with `*.test.ts` files beside the code they test, importing with the `.ts` extension. Fixtures live in each package's `test/fixtures/`.
- **No network in unit tests:** pass a fake `fetch`.
- **Security code needs hostile cases:** path traversal, symlinks, injected prompts, oversized or malformed scanner output, whatever applies.
- **And a mutation check:** break one guard on purpose, confirm a test fails, then restore it. If no test fails, an assertion is missing.

### Writing

British spelling. Short, plain sentences and labels, in the style of the [README](README.md).

## Dependencies

The workspace settings in `pnpm-workspace.yaml` enforce most of these.

- **Exact pins:** no `^` or `~` ranges.
- **Releases at least 7 days old:** pnpm's [`minimumReleaseAge`](https://pnpm.io/settings/dependency-resolution#minimumreleaseage) refuses anything newer, which gives the registry time to catch a compromised release.
- **No install scripts:** dependencies never run code when installed.
- **A new dependency needs a reason in the issue:** what it does, why the standard library or an existing dependency can't, and how well it's maintained.

## Before you open a pull request

Run these from the repository root, on Node 24 or later:

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs the type check, Biome's lint and format check, the tests and the build. All four must pass.

Then:

- **No CR bytes:** the repository uses LF line endings on every OS. In Git Bash, this should print nothing:

  ```sh
  git ls-files -co --exclude-standard | xargs grep -l $'\r'
  ```

- **Changed a workflow?** Run [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://github.com/zizmorcore/zizmor):

  ```sh
  actionlint
  zizmor --offline --persona pedantic .github/
  ```

- **Read your own diff** for anything private or secret before you push.

Keep each pull request to one change, with a one-line, sentence-case commit message in plain English, like "Add the SARIF export".
