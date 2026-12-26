# 0084 — Turborepo for build, lint, and test tasks

**Status:** Implemented
**Package:** repo tooling — root config, every `packages/*/package.json` (`scripts` and `wireit` only), CI, and git hooks
**Date:** 2026-12-22

## Problem

Task running is split across two tools. `lerna run` orders packages by dependency, and Wireit caches
the scripts inside each package. Neither sees the whole picture, which causes two problems.

**The cache can hide a broken build.** Each package's Wireit config lists only its own files as
inputs, not the workspace packages it depends on. Removing the `queryRecords` export from
`simply-core` breaks `simply-data-core`, but with a warm cache `lerna run build` still exits 0:
Wireit sees no change in `simply-data-core` and skips it. A cold build does catch it. `test.yml`
restores a Wireit cache, so CI is exposed too.

**Cached runs are slow.** Lerna starts a Wireit process per package even when there is nothing to do.

Measured on 4 cores, running `compile` and `lint` for all 18 packages:

| Scenario                      | Lerna + Wireit | Turborepo |
| ----------------------------- | -------------: | --------: |
| Cold                          |           110s |      111s |
| Nothing changed               |            13s |      0.7s |
| `simply-cicd-core` edited     |            16s |      4.5s |
| Upstream export removed, warm |     **passes** | **fails** |

These are single runs, so treat small differences as noise. **Cold builds do not get faster.** That
time is `tsc` and type-aware ESLint, not the task runner.

## Decision

Replace `lerna run` and Wireit with Turborepo for `compile`, `lint`, `test:compile`, and `test:only`.
Keep Lerna for versioning, changelogs, GitHub releases, and publishing, where it works.

## Behavior

The root commands contributors type stay the same:

| Command              | Ran before            | Runs now                                                  |
| -------------------- | --------------------- | --------------------------------------------------------- |
| `pnpm run build`     | `lerna run build`     | `turbo run compile lint`                                  |
| `pnpm run compile`   | `lerna run compile`   | `turbo run compile`                                       |
| `pnpm run lint`      | `lerna run lint`      | `turbo run lint`                                          |
| `pnpm test`          | `lerna run test`      | `turbo run test:compile test:only lint`                   |
| `pnpm run test:only` | `lerna run test:only` | `turbo run test:only`                                     |
| `pnpm run format`    | `lerna run format`    | `turbo run format` (uncached, because it writes to `src`) |

Task rules:

| Task           | Waits for                                     | Cached output             |
| -------------- | --------------------------------------------- | ------------------------- |
| `compile`      | `compile` in every upstream workspace package | `lib/**`, `*.tsbuildinfo` |
| `lint`         | `compile` in every upstream workspace package | none (pass result only)   |
| `test:compile` | the package's own `compile`                   | none                      |
| `test:only`    | the package's own `compile`                   | none                      |

A task's cache key covers its package's files, the keys of the tasks it waits for, the lockfile, and
the shared root config (`tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `vitest.setup.ts`).
The link to upstream tasks is what fixes the hidden-failure problem.

`CHANGELOG.md` and `README.md` are left out of the key. `package.json` cannot be: Turborepo always
hashes it. So a release, which bumps versions, invalidates every bumped package and everything that
depends on it. A bump to `simply-core` alone invalidates 12 of the 18.

In CI:

| Workflow      | Turborepo cache                                                                           |
| ------------- | ----------------------------------------------------------------------------------------- |
| `test.yml`    | Restores and saves one per OS, Node version, and commit                                   |
| `docs.yml`    | Restores only. Now runs `compile` instead of `build`, because linting is `test.yml`'s job |
| `release.yml` | None. What gets published is always built from scratch                                    |

`test.yml` also runs on `main` when the release workflow completes, not on the push. GitHub lets a
branch read caches from `main`, and new branches start from the release commit. A cache saved on the
push would hold keys from before the version bump and mostly miss.

Entries older than 14 days are evicted (`cacheMaxAge`), which also keeps the CI cache from growing
without limit.

## Alternatives considered

- **Add upstream packages to each Wireit config.** Fixes the hidden failures without a new tool, but
  18 hand-written dependency lists must then stay in step with `package.json`, and nothing fails
  when one drifts. Cached runs would still start a process per package. This is the fallback if we
  decide against a new dependency.
- **Nx caching.** Lerna already runs tasks through Nx, so an `nx.json` could replace Wireit with no
  new dependency. This is the closest competitor and was not benchmarked. Turborepo is preferred for
  its smaller config, and because it keeps task running independent of the release tool. If adding a
  dependency is the main objection, benchmark this before deciding.
- **Replace Lerna completely** (Nx Release, release-please, Changesets). The versioning complaint was
  a preset setting, now fixed in `lerna.json`. Replacing the release tool would mean rebuilding the
  publish retry and `from-package` recovery in `release.yml` for no build-time gain.

## Implementation plan

1. Add `turbo` as a root dev dependency, and a root `turbo.json` with the rules above.
2. In every package, replace each `"wireit"` script with the command from its `wireit` block, then
   delete the block. The commands are the same in all 18 packages apart from the project name.
3. Point the root scripts and `.husky/pre-push` at Turborepo.
4. In `test.yml`, replace the Wireit cache action with `actions/cache` on `.turbo/cache`, keyed by OS
   and Node version. Add the same step to `docs.yml`.
5. Remove `wireit`. Update `.gitignore` files, `scripts/reset.mjs`, and `CONTRIBUTING.md`.

`simply-project-setup-core` also mentions Wireit, but as published behavior for its users' projects.
It is out of scope.

## Testing

- `pnpm run build` and `pnpm test` pass from a clean checkout on every OS and Node version in
  `test.yml`.
- A second run reports every task as cached.
- With a warm cache, removing an export that another package uses fails the build.
- `pnpm pack` lists the same files for a package before and after the change.

Confirmed locally on Linux with Node 22: 72 tasks and 2,804 tests pass from a cold cache; a repeat
run is fully cached; the removed export fails in `simply-data-core`; editing `tsconfig.json`
invalidates every task; and the packed file lists of `simply-core`, `simply-cicd-core`, and
`simply-aep-core` match what is on npm.

## Decisions made during review

- **Releases do not use a saved cache.** It costs about four minutes per release.
- **Tests run on `main`** to give new branches a cache, using GitHub's cache rather than a Turborepo
  remote cache, which would mean another service or a paid account.
- **No environment variables are declared.** Turborepo hides undeclared variables from tasks, and
  the test suites pass that way. A test that needs one must list it in `turbo.json`.
- **Telemetry is off in CI** through `TURBO_TELEMETRY_DISABLED`. `CONTRIBUTING.md` says how to turn
  it off locally.

## Known limitation

Wireit deleted a package's old output when a source file was removed. Turborepo does not, so a
deleted file's output stays in a local `lib/` until `lib/` and `tsconfig.tsbuildinfo` are deleted.
Published packages are not affected, because releases build from a fresh checkout.
