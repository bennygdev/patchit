# Contributing to patchit

Thanks for wanting to help. patchit is in early design, so this guide says how to help now and how the code will be written once there's code to change.

## How contributions work today

- **Issues are welcome now:** bugs, ideas, and questions about the plan. Use the [bug](https://github.com/bennygdev/patchit/issues/new?template=bug.yml) or [feature](https://github.com/bennygdev/patchit/issues/new?template=feature.yml) form.
- **Pull requests open after v0.1.** Until then the design moves too fast to review outside changes. Open an issue instead, and it can become a pull request later.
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
