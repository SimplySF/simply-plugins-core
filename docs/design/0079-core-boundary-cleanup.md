# 0079 — Core boundary cleanup

**Status:** Accepted — step 1 landed with this doc. Step 2 is [0080](0080-cicd-core-subpath-exports.md). Step 4 is [0082](0082-shared-git-runner.md). Steps 3 and 5 each get their own design doc before code. Step 3 was tried in #359 and backed out in #361: it removes `simply-core` root exports, so it needs a major release.
**Package:** sequencing doc. Follow-ups touch `packages/simply-cicd-core`, `packages/simply-core`,
`packages/simply-project-core`, and `packages/simply-project-init-core`. The documentation
corrections in step 1 land with this doc; they do not get their own design doc.
**Date:** 2026-12-20

## Problem

The library split is holding. Eighteen packages, no oclif imports under `packages/*/src`, domain
packages depend downward on `simply-core` and `simply-report`, and `simply-aep-core` stays off the
kernel entirely. Two boundaries are not holding, and the docs that describe them are behind the
tree.

Counted on 2026-12-21 against `main` at `4054344`, so later readers can tell a snapshot from a law:

| Package            | `src` files | `src` lines | Notes                                                                                                                                                            |
| ------------------ | ----------: | ----------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `simply-cicd-core` |          79 |      10,743 | Plus 11,050 lines of tests. Root `src/index.ts` is 67 `export *` lines covering build, deploy, notify, happy-soup, dependabot, schemas, and the process helpers. |
| `simply-core`      |          26 |       3,803 | Query, CSV, `sfdx-project.json`, `.sfdevrc.json`, VCS clients, and the Setup HTML session.                                                                       |
| `simply-aep-core`  |          74 |       9,297 | No dependency on `simply-core`. Left that way on purpose.                                                                                                        |

**`simply-cicd-core` is a CI runtime with one public barrel.** [0019](0019-plugin-core-library-extraction.md)
and [0037](0037-simply-cicd-core.md) said `build/` and `deploy/` should stay out of the library,
because they shell out to `sf` and `git`. [0053](0053-simply-cicd-core-common.md) moved them anyway.
[0054](0054-cicd-core-sf-libraries.md) replaced the `sf` calls that have a library equivalent.
`exec/sfCli.ts` still exists, `sfPlugins.ts` still spawns `sf`, and git, npm, and the delta binaries
are still process calls. A caller that wants the ALM registry loads source-tracking, packaging,
Apex, and permissions. Happy-soup and notify work still in progress
([0063](0063-happy-soup-release-branches.md), [0065](0065-happy-soup-merge-release.md),
[0070](0070-notify-canceled-cards.md), [0072](0072-happy-soup-branch-sync.md)) is landing in that
same barrel.

**Importing `simply-core` registers VCS providers.** `src/index.ts` re-exports `src/vcs/index.ts`,
and that module calls `registerVcsProvider` for GitHub and GitLab at import time. The registry is a
process-global `Map`. Every importer loads `@simplysf/simply-gitlab-core`, including callers that
only wanted `queryRecords` or the CSV writer. Eleven packages pin `workspace:^1.13.4` on
`simply-core`, so a kernel change ratchets the floor for most of the monorepo.
`package.json` still describes the package as "Shared internal utilities".

**Git and GitLab are implemented more than once.**

| Caller                     | How it runs git                                                    | How it talks to GitLab                          |
| -------------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| `simply-project-init-core` | Injected `GitRunner`, `execFile`, no shell, `protocol.allow=never` | Direct `@simplysf/simply-gitlab-core` `^0.14.0` |
| `simply-cicd-core`         | `execa` in `src/git.ts` and in build/deploy/notify                 | `VcsProvider` in `simply-core`                  |
| `simply-project-core`      | `execa` in `src/release/git.ts` and `src/release/rollForward.ts`   | `VcsProvider` in `simply-core`                  |

`simply-core` depends on `@simplysf/simply-gitlab-core` `^0.15.0`. pnpm can install both ranges.
[0066](0066-gitlab-provider-on-simply-gitlab-core.md) already chose `GitLabClient` as the HTTP stack
for the VCS provider. Project init never went through that provider.

**The written map disagrees with the tree.**

- Root `README.md` says fourteen packages are published, then "all eighteen". The table under that
  sentence lists eighteen.
- `site/src/content/docs/index.mdx` omits `simply-project-init-core` from the card grid and from the
  install block. `site/src/content/docs/guides/simply-project-init-core.md` exists, and the sidebar
  already links it.
- [0035](0035-simply-project-setup-core.md) is `Draft` in the file and `Planned` in this index.
  The package shipped in PR #182 and is published at 0.4.13.
- [0037](0037-simply-cicd-core.md) is `Draft` in the file and `Planned` in this index, and its
  decision still says not to extract `build/` and `deploy/`. The `alm/`/`vcs/` split shipped in
  PR #186. `@simplysf/simply-cicd-core` is published at 0.23.1.
  [0053](0053-simply-cicd-core-common.md) is the doc that moved the rest of `common/`.

[0046](0046-simply-flow-core.md) is not part of this drift. Its status line already says the
library shipped and the plugin side is still open.

## Decision

Do the cleanup as five steps, in the order below. This doc sequences them. It does not implement
steps 2–5. Each of those gets its own short design doc, agreed before code, because each one
changes a public entry point or a cross-package dependency. Step 1 is documentation that restores
the map to the tree, and it lands in the same change that marks this doc accepted.

1. **Correct the map.** README package count, the docs-site home page entries for
   `simply-project-init-core`, and the status lines plus index rows for 0035 and 0037. 0037's body
   stays as the historical record; a short note at the top points at 0053 for what actually
   shipped. Do not rewrite 0037 as if the rejected boundary had been the one implemented.
2. **Stop widening the `simply-cicd-core` root barrel.** Add subpath exports for the folders that
   already exist (`alm`, `build`, `deploy`, `notify`, `happySoup`, `sfdxDependabot`). New work
   lands on a subpath. Whether the root barrel keeps re-exporting `exec/sfCli`, `git`, and
   `logger` is an open question for that follow-up, because those names are already public and
   dropping them is a breaking change for `simply-plugins`.
3. **Split the `simply-core` entry point.** VCS registration moves off the root import. Providers
   register on first `createVcsProvider`, or the root barrel stops re-exporting `./vcs/index.js`
   and callers use a subpath. `setup/setupSession` is in the same follow-up only if that doc finds
   a second caller is the only reason it lives on the root.
4. **One git runner.** Lift `simply-project-init-core`'s `GitRunner` (no shell, protocol lockdown,
   credentials in the environment) into `simply-core`. `simply-cicd-core` and `simply-project-core`
   call it. No `simple-git` dependency.
5. **One GitLab stack.** `simply-project-init-core` depends on the same
   `@simplysf/simply-gitlab-core` range as `simply-core`. It creates projects through
   `VcsProvider` when that provider already exposes the calls. A direct `GitLabClient` call stays
   only for an API the provider does not have, and that exception is named in the follow-up doc.

Out of scope, including things the review considered and this doc rejects as part of the sequence:

- Merging domain packages, or folding `simply-aep-core` into `simply-core`. Its isolation is the
  original [0009](0009-aep-library-consumption.md) boundary, and it is still the package an editor
  can embed without the kernel.
- Publishing `build/` and `deploy/` as separate npm packages. Subpath exports come first. A package
  split waits until a consumer needs to depend on one slice without the others.
- Rewriting the in-flight happy-soup and notify docs. They keep shipping. Once step 2's subpaths
  exist, later work in those areas prefers the subpath.
- Replacing `execa` or `execFile` with `simple-git`. [0054](0054-cicd-core-sf-libraries.md) already
  deferred that, and step 4 only unifies the runner we have.

## Behavior

Nothing in this doc changes a published API. The constraints every follow-up has to keep:

| Step | What stays true for callers                                                                                                                                                                                |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | No runtime change. README, the site home page, and design statuses match the packages that are already published.                                                                                          |
| 2    | Existing root imports from `@simplysf/simply-cicd-core` keep working unless that follow-up's own doc explicitly makes a major-version break and names every `simply-plugins` call site.                    |
| 3    | `queryRecords`, the CSV writer, `readSfdxProject`, and `loadSfDevRc` stay on the root entry. A caller that does not touch VCS does not construct a `GitLabClient`.                                         |
| 4    | Git still shells out to `git` on `PATH`. Tokens stay in the environment, not in argv. The protocol lockdown from `simply-project-init-core` applies to the CI and release runners too.                     |
| 5    | `createVcsProvider('gitlab', …)` keeps the contract [0066](0066-gitlab-provider-on-simply-gitlab-core.md) documents. Project init does not gain a second HTTP client for calls the provider already makes. |

## Alternatives considered

**Implement all five steps in one pull request.** Rejected. Steps 2–5 each change a public surface
or a dependency range, and [0019](0019-plugin-core-library-extraction.md) already rejected a
multi-package extraction in one review for the same reason. One PR would also force the doc-only
corrections to wait on the slowest boundary.

**Write five design docs now.** Rejected. Scope is not locked. This doc is the handoff. Each
follow-up is written immediately before its own implementation, when "what does this file actually
export" is still fresh.

**Split `simply-cicd-core` into published packages now.** Rejected for this sequence. The folder
seams are real, but a new package means a release, a `simply-plugins` dependency, and a docs-site
entry. Subpath exports give callers a slice without that, and they do not stop a later split.

**Leave the git and GitLab duplication until a bug forces it.** Rejected. The two
`simply-gitlab-core` ranges can already install side by side, and the CI git runner does not have
the protocol lockdown project init added on purpose. Both are current facts, not hypotheticals.

**Put the plan in chat or in assistant memory instead of a design doc.** Rejected. A change to how
these packages depend on each other is exactly what this directory is for, and a memory note is
not reviewable with the diff.

## Implementation plan

Write these in order. Do not start a later step's code in the same change as an earlier step's doc.

1. **This doc, plus the map corrections.** Files: root `README.md` (the "fourteen" sentence),
   `site/src/content/docs/index.mdx` (card and install entry for `simply-project-init-core`,
   matching the existing cards), status lines and index rows for 0035 and 0037, and a pointer at
   the top of 0037 to 0053. Set this doc's status to `Accepted` in the same change. No package
   `src/` edits.
2. **Follow-up design, then code, for the CI/CD subpaths.** Package: `simply-cicd-core`. Name
   every subpath, whether `package.json` `exports` grows those subpaths only, and what happens to
   `exec/sfCli.js`, `git.js`, and `logger.js` on the root barrel. Update `test/index.test.ts` for
   whatever the root still exports. Check `simply-plugins` before removing any root name.
3. **Follow-up design, then code, for the `simply-core` entry point.** Package: `simply-core`.
   Move registration off the import side effect. List every in-repo importer of `createVcsProvider`
   and `GitLabProvider` (`simply-cicd-core`, `simply-project-core`, and their tests) and say which
   import path they switch to. Confirm a root import no longer loads `simply-gitlab-core`.
4. **Follow-up design, then code, for `GitRunner`.** Packages: `simply-core` (new module),
   `simply-project-init-core` (switch its local runner to the shared one, or re-export it),
   `simply-cicd-core`, `simply-project-core`. Keep the injected-function shape so tests do not
   spawn git.
5. **Follow-up design, then code, for the GitLab range.** Packages: `simply-project-init-core`,
   and `simply-core` only if the provider needs a method project init already uses. One range in
   `package.json`. Drop the extra `minimumReleaseAgeExclude` entries in `pnpm-workspace.yaml` if
   they exist only to allow the older range.

## Testing

No tests in step 1. The docs workflow's link check covers the site home page.

Each later step keeps that package's `test/index.test.ts` export-key pin, and adds the case its
own doc names:

- Step 2: a root import still resolves the names that stayed public, and a subpath import resolves
  the slice.
- Step 3: importing the root entry does not call `registerVcsProvider`. Creating a provider still
  returns the built-in GitHub and GitLab implementations.
- Step 4: the shared runner is invoked with the protocol-lockdown arguments, and a failed command
  does not include the credential in the error.
- Step 5: project init's GitLab calls are covered by the existing project-init tests against
  whichever client the follow-up keeps.

## Open questions

- **First slice.** Resolved: step 1 only. It is the only step this doc specifies file by file.
  Step 2 starts with its own design doc, not in this change.
- **Root barrel of `simply-cicd-core`.** Additive subpaths, with the root left as it is, or a
  major that stops exporting `exec/sfCli`, `git`, and `logger`. The follow-up doc decides after
  listing `simply-plugins` imports. This doc does not pre-commit to the break.
- **`setup/setupSession`.** Leave it on the `simply-core` root, or move it in the same change as
  VCS. Decide in the step 3 doc by listing its callers, not here.
- **Project creation on `VcsProvider`.** Step 5's doc checks whether `VcsProvider` can create a
  project from a template. If it cannot, project init keeps a direct `GitLabClient` call and only
  the version range is unified.
