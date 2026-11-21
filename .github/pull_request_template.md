## What and why

Closes #

## Checks run

- [ ] `pnpm install --frozen-lockfile`
- [ ] `pnpm check` passes
- [ ] No CR bytes
- [ ] Workflows changed: `actionlint` and `zizmor --offline --persona pedantic .github/` are clean
- [ ] Hostile cases and a mutation check, if this touches security code

## Sign-off

- [ ] Every commit is signed off (`git commit -s`) under the [Developer Certificate of Origin 1.1](https://developercertificate.org/)

## Nothing private

- [ ] The diff, commits and this description contain no real secrets, tokens, private code or real scan findings
