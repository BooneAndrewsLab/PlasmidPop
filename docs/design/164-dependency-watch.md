# 164. Watching dependencies for known vulnerabilities (#471)

A read-only review (2026-11-29) found that nothing watched the dependencies
for new advisories: no Dependabot or Renovate config, no audit in CI. The
issue asked for one or the other. Both went in, because they answer different
questions, and neither touches `ci.yml`.

## What was added

- **`.github/dependabot.yml`**: weekly version updates for npm and for the
  GitHub Actions the workflows use. Minor and patch updates are grouped, the
  seven runtime dependencies apart from the tooling, so a week is a few pull
  requests; a major version comes alone. `ci.yml` runs on each as on any pull
  request. This is what keeps the tree current, which is most of the defence.
- **`.github/workflows/audit.yml`**: `npm audit --omit=dev --audit-level=high`
  every Monday, on a push or pull request that changes `package.json` or
  `package-lock.json`, and by hand. It reads the lockfile; nothing is
  installed, and it takes seconds.

## Why the audit is not a step of `ci.yml`

- The deploy gate (`deploy.yml`, #374, #468) requires a successful `ci.yml`
  run on the release commit. An advisory is published against code that has
  not changed; as a CI step it would turn an unrelated push red and block a
  release for something a release may be the only way to fix.
- `npm audit` is a network call to the registry. A CI step that fails when
  the registry hiccups is the flaky kind.
- As its own workflow a failure is a notification with one meaning: a
  shipped dependency has a known high or critical advisory. It blocks nothing.

## Why runtime only, and why high

- `--omit=dev`: the site is a static bundle. Only `dependencies` reach a
  user; an advisory in Vite's dev server, ESLint or a test runner describes a
  risk to a developer's machine, real but different, and there are always
  some. On 2026-12-03 the full audit reported 27 (1 critical, 4 high, 21
  moderate, 1 low), every one in a development dependency, while
  `--omit=dev` reported 0. An audit that fails on those is red on day one and
  teaches everyone to ignore it. Dependabot's grouped tooling updates are
  what clears them.
- `--audit-level=high`: a moderate or low advisory in a runtime dependency
  still shows in the log and in Dependabot's alerts, but does not fail the
  run. Most are for code paths a client-side bundle cannot reach; whether one
  matters here is a judgement, and the weekly update usually removes it first.

## Limits, and the owner's steps

- Dependabot **alerts** and **security updates** (a pull request per
  advisory, outside the weekly schedule) are repository settings, under
  Settings > Advanced Security, not something a file can switch on. They are
  the owner's step, with the other settings in #470.
- Neither tool knows whether vulnerable code is reachable from the bundle;
  both report by version range. A finding is a prompt to look.
- A fix reaches users only with a release (`deploy.yml`), so a real finding
  in a runtime dependency means a patch release, as `SECURITY.md` says.
- `npm audit fix` is not run by anything. Updates come as reviewed pull
  requests.
