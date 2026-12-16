# 0078 — Deploy rules: only require a dependency the merge request changes

**Status:** Draft
**Package:** `simply-cicd-core` (consumed by `simply-cicd` in `simply-plugins`)
**Date:** 2026-12-16

## Problem

Since [0077](0077-deploy-rules-sfdx-dependencies.md), a deploy rule fails when its `deploymentName`
is a dependency in `sfdx-project.json` but is missing from the deploy config. That holds for every
merge request, including one that leaves the dependency alone. The same version is being deployed
again, so the failure demands an entry that has nothing new to deploy.

## Decision

The failure applies only to a dependency whose version the current merge request changes. The check
compares `sfdx-project.json` with the same file at the merge request's base commit, which it finds
from what GitLab CI and GitHub Actions already provide, so pipelines need no new flag or variable.
Outside a merge request the missing-dependency check doesn't run.

## Behavior

For a rule naming a dependency that the deploy config is missing:

| Situation                                                  | Result                            |
| ---------------------------------------------------------- | --------------------------------- |
| Merge request, version same as at the base                 | skipped, with an info line        |
| Merge request, version added, upgraded or downgraded       | **failure**, as in 0077           |
| Merge request, no `sfdx-project.json` at the base          | **failure**: every version is new |
| Merge request, base can't be determined, fetched or parsed | warning, then **failure**         |
| No merge request (branch pipeline, local run)              | skipped, with a debug line        |

A deployment that _is_ in the config is still checked for its required stages, changed or not.

A version is everything that pins it: `package`, `versionNumber`, `branch`, and the ID the alias
points to in `packageAliases`. A `LATEST` pin that's textually the same is unchanged, even if it
would resolve to a newer build. With several package directories, the dependency is changed when any
of its versions isn't at the base.

The base commit:

| Pipeline                                    | Base                                                             |
| ------------------------------------------- | ---------------------------------------------------------------- |
| GitLab merge request                        | `CI_MERGE_REQUEST_DIFF_BASE_SHA`                                 |
| GitLab merged results                       | `CI_MERGE_REQUEST_TARGET_BRANCH_SHA`                             |
| GitHub pull request, merge commit (default) | the first parent of `HEAD`                                       |
| GitHub pull request, head checked out       | the merge base of `HEAD` and the event's `pull_request.base.sha` |

In a merged results pipeline and a GitHub merge commit, the checkout contains the target branch's
latest changes, so comparing with the fork point would blame the merge request for them. A commit
missing from a shallow clone is fetched from `origin`. Git only runs when a rule would otherwise
fail.

This applies to the `validate` commands and to every deploy stage, which share the check.

## Alternatives considered

**A `--base-ref` flag with a `SIMPLY_CICD_*` variable.** It matches how other CI context is passed,
but every pipeline would have to set it on `validate` and each stage to get what should be the
default behavior.

**Still failing outside a merge request.** There's no change to compare there, so it would keep
demanding entries for packages that didn't change.

**Skipping when the base can't be read.** A fetch problem would silently turn the check off.

**Comparing with the version installed in the org.** `validate` has no org.

## Implementation plan

1. `src/deploy/mergeRequestBase.ts`, internal: `detectMergeRequest` and
   `readMergeRequestBaseProject`.
2. `validateDeploymentRules` takes an optional `loadBaseProject`. Without it, `project` behaves as
   before. `loadAndValidateDeployConfig` passes both, and only in a merge request.
3. `simply-plugins`: the `validate` command messages describe the narrower failure, with the
   dependency bump.

## Testing

- `deployCommon.test.ts`: unchanged, upgraded, downgraded, added, repinned and repointed
  dependencies, no base, and a present deployment's stages.
- `validate.test.ts`: an unchanged dependency passes, and so does a run outside a merge request.
- `mergeRequestBase.test.ts`: every row of the base table, against real git repositories and shallow
  clones.

## Open questions

None. Detecting the base on both platforms, and skipping outside a merge request, were decided with
the user on 2026-12-16.
