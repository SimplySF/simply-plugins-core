# 0072 — Syncing environment branches after a merge into production

**Status:** In progress (`simply-plugins-core` implemented; waits on the `simply-gitlab-core` release with `deleteBranch`, then `simply-plugins`)
**Package:** `packages/simply-core` (a VCS provider method) and `packages/simply-cicd-core` (the
configuration and the operation); `packages/simply-cicd` (the command, in `simply-plugins`, where
this doc is duplicated as its 0075)
**Date:** 2026-12-03

## Problem

In a happy-soup repository, a release lands on the production branch (`environment/production` by
default). [0065](0065-happy-soup-merge-release.md) has the pipeline merge it there once production
is closed out, and hotfixes land there by hand. The lower environment branches, such as
`environment/ldvtest` or `environment/uat`, don't get those commits. Until someone merges production
back into each of them, they drift from production: the next release is tested against a base that
isn't what production runs, and conflicts that should have shown up early surface during the
production deployment instead.

Today a person has to remember to open a merge request from production into each environment branch
and merge it, after every release and every hotfix.

## Decision

Add a list of sync rules to `config/release.json`, under the key **`branchSync`**. Each rule names a
source branch and the environment branches that should follow it.

Add a command, **`sf simply cicd happy-soup sync-branches`**. The pipeline runs it on every push to
a configured source branch. For each target of the matching rule, it:

1. Creates a short-lived `branch-sync/<target>` branch at the pushed commit.
2. Opens a merge request from that branch into the target.
3. Merges it when the platform allows.

If a target can't merge, its merge request stays open for a person to finish. The command still
handles the other targets, then fails the job and names each target that's stuck.

The operation lives in `simply-cicd-core` as `syncEnvironmentBranches`, next to
`mergeReleaseMergeRequest`, and shares its mergeability polling. The command lives in `simply-cicd`'s
`happy-soup` topic, not under `deploy happy-soup`, because it doesn't deploy anything. The deploy
stage frame (`runDeployStage`) also installs the Salesforce deployment plugins, which this command
doesn't need.

## Behavior

### Configuration: `config/release.json`

```json
{
  "productionBranch": "environment/production",
  "branchSync": [
    {
      "source": "environment/production",
      "targets": ["environment/ldvtest", "environment/uat"]
    }
  ]
}
```

| Field                  | Default            | Meaning                                                         |
| ---------------------- | ------------------ | --------------------------------------------------------------- |
| `branchSync`           | `[]`               | The sync rules. With none, the command does nothing and passes. |
| `branchSync[].source`  | `productionBranch` | The branch whose pushes are synced.                             |
| `branchSync[].targets` | required, ≥ 1      | The branches that receive the source's commits, in this order.  |

Targets are exact branch names. Patterns such as `environment/*` aren't supported (see
Alternatives). `parseReleaseConfig` rejects, naming the field:

- a target equal to its own source
- the same target in two rules, because each target has one sync branch
- a cycle across rules, such as `A → B` and `B → A`, because each sync would trigger the other
- an empty `targets` list

### `sf simply cicd happy-soup sync-branches`

```bash
sf simply cicd happy-soup sync-branches \
  --ci-commit-ref-name "$CI_COMMIT_REF_NAME" --ci-commit-sha "$CI_COMMIT_SHA" \
  --ci-project-path "$CI_PROJECT_PATH" --project-access-token "$PROJECT_ACCESS_TOKEN"
```

| Flag                           | Default                        | Env variable                       | Meaning                                                                                                 |
| ------------------------------ | ------------------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `--ci-commit-ref-name`         | required                       | `SIMPLY_CICD_CI_COMMIT_REF_NAME`   | The branch that was pushed. Picks the rule whose `source` it is.                                        |
| `--ci-commit-sha`              | required                       | `SIMPLY_CICD_CI_COMMIT_SHA`        | The commit to sync. Each sync branch starts here, so a later push to the source doesn't change the run. |
| `--ci-project-path`            | required                       | `SIMPLY_CICD_CI_PROJECT_PATH`      | Addresses the project in the API (`group/project` or `owner/repo`).                                     |
| `--project-access-token`       | required                       | `SIMPLY_CICD_PROJECT_ACCESS_TOKEN` | Needs `api` scope on GitLab, or `contents: write` and `pull_requests: write` on GitHub.                 |
| `--ci-pipeline-url`            | none                           | `SIMPLY_CICD_CI_PIPELINE_URL`      | Linked from each sync merge request's description.                                                      |
| `--wait`                       | `10` (minutes)                 | `SIMPLY_CICD_MERGE_WAIT`           | How long to wait, per target, for the platform to decide whether the merge request can merge.           |
| `--dry-run`                    | `false`                        | `SIMPLY_CICD_DRY_RUN`              | Report what would sync without creating or merging anything.                                            |
| `--vcs-provider`, `--vcs-host` | as the other happy-soup stages |                                    | Which platform and instance to talk to.                                                                 |

The configuration is read from `config/release.json` in the job's checkout, as `merge-release` reads
`productionBranch`.

If no rule has `--ci-commit-ref-name` as its source, the command logs
`No branch sync is configured for <branch>.` and passes. A pipeline can run the job on a broad rule
without failing on branches that aren't synced.

### Steps, per target, in the configured order

The sync branch is `branch-sync/<target>`, for example `branch-sync/environment/ldvtest`.

1. **Check the target.** If the target branch doesn't exist, the target fails with
   `environment/ldvtest doesn't exist. Create it, or remove it from branchSync in config/release.json.`
2. **Pick up an earlier sync.** If an open merge request from the sync branch into the target already
   exists, an earlier run left it there. Wait for it and merge it, as in steps 6 and 7. If it's still
   blocked, the target is `Blocked` and the command moves on. If it merges, go on to step 3, so
   commits pushed since then are synced in the same run.
3. **Check whether anything is missing.** List the commits on `--ci-commit-sha` that aren't on the
   target (`compareRefs(target, sha)`). If there are none, the target is `Up to date`.
4. **Clear a leftover sync branch.** If the sync branch exists without an open merge request:
   - If all of its commits are already on the target, it's left over from a merge, so delete it.
   - Otherwise someone may have work on it. Fail the target without touching the branch:
     `branch-sync/environment/ldvtest has commits that aren't on environment/ldvtest, and no open merge request. Open one from it, or delete the branch.`
5. **Open the sync.** Create the sync branch at `--ci-commit-sha`, then open a merge request from it
   into the target. It isn't a draft, and GitLab's "delete source branch" is set on it.
   - Title: `Sync environment/production into environment/ldvtest`.
   - Description: the source commit, the commit count, and the pipeline URL when given.
6. **Wait for mergeability.** Use the same polling as `merge-release`
   ([0065](0065-happy-soup-merge-release.md), step 4), for up to `--wait` minutes. A brand-new merge
   request always starts out `checking`. Unlike `merge-release`, running out of time doesn't fail
   the run: the target is `Blocked` with the last status, and the merge request stays open.
7. **Merge,** guarded by the sync branch's head SHA. It's never squashed: a squash commit leaves the
   source commits out of the target's history, so the next sync would offer the same changes again
   and conflict with them. The merge request asks GitLab to delete the sync branch, and the command
   then deletes it with `deleteBranch` on both platforms. A branch that's already gone (GitLab's own
   deletion, or GitHub's "Automatically delete head branches") counts as deleted, and a failed
   delete doesn't undo the `Merged` status: step 4 clears the branch on the next run.

If the platform reports that the merge request can't merge, it stays open, and the target is `Blocked`
with the reason in plain words:

| Reason                            | Message points at                                                                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conflict, or GitLab `need_rebase` | Merge the target into the sync branch, resolve the conflicts there, then merge the merge request. Don't rebase it: a rebase copies production's commits onto the target as new commits. The source branch is never touched. |
| Approvals                         | The approvals still missing. The command doesn't approve its own merge requests. Once approved, merge it, or retry the job.                                                                                                 |
| Checks                            | The target requires a pipeline or status checks that haven't passed in `--wait` minutes. Merge it once they pass, or retry the job.                                                                                         |
| Discussions, or anything else     | The platform's status, plus the merge request's URL.                                                                                                                                                                        |
| The platform refuses the merge    | The platform's error. The merge request stays open, so it's `Blocked`, not `Failed`.                                                                                                                                        |

Any other error on one target, such as an API failure, makes that target `Failed` with the error's
message. The remaining targets still run.

### Result and exit status

The operation returns one entry per target:

```ts
type BranchSyncTarget = {
  target: string;
  status: 'Merged' | 'Up to date' | 'Would sync' | 'Blocked' | 'Failed';
  /** Commits on the source that weren't on the target when the run started. */
  commits: number;
  mergeRequest?: { iid: number; title: string; webUrl?: string };
  mergeCommitSha?: string;
  /** Why it's Blocked or Failed, and what to do. */
  detail?: string;
};
```

The command prints one line per target and then the details of any that are stuck:

```
Synced environment/production (3f9c2a1b) into 2 branches:
  environment/ldvtest  Merged      4 commits  !412  → 9ab31c07
  environment/uat      Blocked     4 commits  !413  conflicts with environment/uat
```

The job fails (exit 1) if any target is `Blocked` or `Failed`. It passes if every target is `Merged`,
`Up to date`, or `Would sync`.

### Pipeline wiring (GitLab example, for the guide)

```yaml
sync-environment-branches:
  stage: .post
  rules:
    - if: '$CI_COMMIT_BRANCH == "environment/production" && $CI_PIPELINE_SOURCE == "push"'
  script:
    - sf simply cicd happy-soup sync-branches
      --ci-commit-ref-name "${CI_COMMIT_REF_NAME}" --ci-commit-sha "${CI_COMMIT_SHA}"
      --ci-project-path "${CI_PROJECT_PATH}" --project-access-token "${PROJECT_ACCESS_TOKEN}"
      --ci-pipeline-url "${CI_PIPELINE_URL}"
```

`merge-release` merges through the API, and that merge is a push to the production branch, so this
job runs after every release merge as well as after hotfixes.

Creating a `branch-sync/*` branch is a push, so it starts a branch pipeline on GitLab. The guide adds
a `workflow: rules:` entry that skips `branch-sync/` branches. Without it, any job without `rules:`
runs there. Each merge into a target is also a push, so the target's own pipeline runs as usual. For
example, `environment/ldvtest`'s pipeline can deploy the synced commits to LDVTEST.

## API changes

### `simply-core`: `VcsProvider`

One new member. It's **optional**, following the convention [0061](0061-project-release-create.md)
set up, so third-party providers still compile:

```ts
/** Deletes a branch. Resolves without error when the branch doesn't exist. */
deleteBranch?(project: VcsProjectRef, branchName: string): Promise<void>;
```

- GitLab: `DELETE /projects/:id/repository/branches/:branch`.
- GitHub: `DELETE /repos/:owner/:repo/git/refs/heads/:branch`.

A branch that's already gone counts as success on both: a 404 on GitLab, and a 404 or a 422
"Reference does not exist" on GitHub. On GitLab it goes through a new `GitLabClient.deleteBranch` in
`@simplysf/simply-gitlab-core` (simply-gitlab's 0015), since that client's `request` is private.
The operation checks for every optional method it uses (`getMergeability`, `mergeMergeRequest`,
`deleteBranch`) before it reads anything; it finds the open sync with the required
`findOpenMergeRequest`.

`createBranch`'s `ref` can now be a full 40-character commit SHA on GitHub too. GitLab already took
one; GitHub's provider looked every `ref` up as a branch name. A missing one fails with
`The <kind> provider does not support syncing branches (missing …).`

### `simply-cicd-core`

- `parseReleaseConfig` returns `branchSync: { source: string; targets: string[] }[]`, with each
  `source` defaulted to `productionBranch`.
- `syncEnvironmentBranches(options): Promise<BranchSyncResult>`, exported from the package index. It
  prints nothing; the command reports the result, as `merge-release` does.
- `waitForMergeability` moves from `mergeReleaseMergeRequest.ts` to `happySoup/mergeability.ts`
  (internal, not exported), so both operations share it. It now reports a timeout instead of
  throwing, and `merge-release` turns that into the same error as before, so its behavior doesn't
  change. `DEFAULT_MERGE_WAIT_MINUTES` moves with it and is re-exported where it was.
- `branchSyncFailed(result)` says whether any target is `Blocked` or `Failed`, which is what the
  command's exit status follows.

## Alternatives considered

- **Merge and push with git in the job.** Simpler, and it needs only write access to the
  repository. Rejected for these reasons:
  - Protected environment branches refuse a direct push.
  - It skips the approvals and checks those branches require.
  - A conflict fails the job with nothing left for a person to pick up.
- **A merge request straight from the production branch.** It needs no extra branch. Rejected for
  these reasons:
  - When a conflict is resolved in GitLab's UI, GitLab commits the resolution to the merge request's
    source branch. That would be the production branch, outside any review.
  - On GitHub, "Automatically delete head branches" would try to delete the production branch after
    the merge, which only branch protection stops.
  - A sync branch keeps the production branch read-only for this feature.
- **A sync branch per run** (`branch-sync/<target>/<sha>`). A stuck sync would never block a new
  one. Rejected because stuck syncs would pile up as open merge requests that overlap. One merge
  request per target, picked up again by the next run, leaves one obvious thing to fix.
- **A flag on `merge-release`.** That would only sync after the pipeline's own release merges, and
  miss hotfixes and manual merges into production. Running on the push to the source branch covers
  every path. The job can also be retried on its own.
- **A `deploy happy-soup` stage.** It isn't a deployment, and the stage frame installs the Salesforce
  deployment plugins for nothing.
- **Glob targets** (`environment/*`). Rejected for now: an explicit list can be reviewed in a pull
  request, and a new branch never starts receiving merges without someone deciding it should.
  Patterns could still be added to `targets` later without changing the shape of the
  configuration.
- **Configuration in `.sfdevrc.json`.** `config/release.json` already owns `productionBranch`, which
  is the default source, and the release commands read it.

## Implementation plan

`simply-plugins-core`:

0. `simply-gitlab`: `GitLabClient.deleteBranch`, exposed as `gitlab branch delete` and
   `gitlab_branch_delete` (its 0015), released first.
1. `simply-core`: add `deleteBranch` to `VcsProvider`, then implement it for GitLab and GitHub, with
   tests; accept a SHA in GitHub's `createBranch`; bump `@simplysf/simply-gitlab-core`.
2. `simply-cicd-core`: add `branchSync` to `releaseConfig.ts`, with its validation and tests.
3. `simply-cicd-core`: move `waitForMergeability` to `happySoup/mergeability.ts`, with no change in
   behavior.
4. `simply-cicd-core`: add `happySoup/syncEnvironmentBranches.ts` and export it, with tests.

`simply-plugins`, after the core release (draft until then):

5. `simply-cicd`: the `happy-soup sync-branches` command, its messages and tests, the command
   snapshot, and the README.
6. Docs site:
   - the job and the `workflow:` rule in the GitLab CI pipeline guide
   - the new variables on the environment-variables page
   - the command reference
   - a short section in the happy-soup release branches guide
   - `branchSync` wherever `config/release.json` is documented
7. Bump `@simplysf/simply-cicd-core`, and add the release to `minimumReleaseAgeExclude`.

## Testing

Unit tests against a fake provider, each pinning one rule:

- A pushed branch with no rule does nothing and passes.
- A target that's up to date creates no branch and no merge request.
- A clean sync creates the branch at `--ci-commit-sha`, opens a merge request that isn't a draft,
  and merges it with `squash: false` and the head SHA. On GitHub, it then deletes the branch.
- A 404 from `deleteBranch` is ignored.
- A blocked target leaves its merge request open, the other targets still run, and the result fails.
- An earlier sync's open merge request that's mergeable now gets merged, and the commits pushed since
  then are synced in the same run.
- A leftover sync branch whose commits are all on the target gets deleted and recreated. One that
  has other commits makes the target fail, and the branch is left alone.
- A missing target fails only that target.
- `--dry-run` calls no method that changes anything.
- A provider without one of the optional methods fails before it changes anything.
- Configuration validation:
  - `source` defaults to `productionBranch`
  - a target equal to its source is rejected
  - a duplicate target is rejected
  - a cycle is rejected
  - an empty `targets` list is rejected

The plugin's command test checks that the flags reach the operation, and that the exit status
follows the result.

## Open questions

- **Merge when the pipeline succeeds.** If the target requires a pipeline that takes longer than
  `--wait`, the target is `Blocked`, though it would merge on its own later. GitLab's
  `merge_when_pipeline_succeeds` and GitHub's auto-merge would avoid that, at the cost of a merge the
  job never sees. Left out until a pipeline actually needs it.
- **Labels on sync merge requests,** for example `branch-sync`, so they're easy to filter. This could
  become an optional `labels` field on a rule.
- **Sending a notification when a sync is stuck,** through the notify commands, beyond the failed
  job.
