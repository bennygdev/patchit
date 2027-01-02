# Verifying a release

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

The scanners get the same care. Each one is pinned in [`core/src/scanners/pins.json`](../../core/src/scanners/pins.json) by version, size and SHA-256 per platform. A new version is adopted only once it's at least 7 days old, its SHA-256 matches from two independent sources, and its signature or build provenance matches the exact workflow and tag that built it. patchit checks the SHA-256 again before every run, and refuses a scanner that has changed. [DESIGN §4](../DESIGN.md#4-scanners-install-and-verify) has the details.
