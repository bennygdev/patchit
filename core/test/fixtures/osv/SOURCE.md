# Advisory text in these fixtures

`captured/*.stdout.txt` is real OSV-Scanner v2.7.1 output, so it holds advisory records served by [OSV.dev](https://osv.dev/) as they read in November 2026: summaries, details, references and credits. Each record keeps the licence of the database it comes from, as listed on [OSV.dev's data sources page](https://google.github.io/osv.dev/data/):

- `GHSA-…`: the [GitHub Advisory Database](https://github.com/github/advisory-database), [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- `GO-…`: the [Go Vulnerability Database](https://pkg.go.dev/vuln/), [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- `RUSTSEC-…`: the [RustSec Advisory Database](https://rustsec.org/), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (the records say so in `database_specific.license`).
- `MAL-…`: [OpenSSF Malicious Packages](https://github.com/ossf/malicious-packages), [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0), the licence in this repository's `LICENSE`.

Also:

- **Attribution:** the text is by the maintainers of each database and the people credited in each record's `credits`. Each record's own page is `https://osv.dev/vulnerability/<ID>`.
- **Changes:** none to the advisory text. The scan root in the output was rewritten to `/scan-root` (see `captured.ts`).
- Other IDs in the output (such as `RLMA-…` and `CVE-…`) appear only as IDs, aliases or the sources a `MAL-` record names, with no text of their own.
