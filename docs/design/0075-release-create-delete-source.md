# 0075 — Deleting the source branch after `release create` promotes the new one

**Status:** Implemented (core); plugin pending
**Package:** `packages/simply-project-core` (logic); `packages/simply-project` (CLI, in
`simply-plugins`, where this doc is duplicated as its 0078)
**Date:** 2026-12-11

## Problem

`simply project release create --set-default` cuts `release/v1.3.0` from `release/v1.2.0`, pushes it,
and makes it the project's default branch: the new release is promoted. The old branch stays on the
remote. Teams that don't patch a release once the next one is cut delete it by hand in the
platform's UI. That step is easy to forget, and the remote fills up with dead release branches that
`roll-forward` and the branch pickers keep listing.

## Decision

Add an opt-in `deleteSource` option to `createRelease`, and a `--delete-source` flag to the command.
After the new branch has been pushed **and** made the default, the source branch is deleted on the
remote through `VcsProvider.deleteBranch`. That method already exists in `simply-core`, for both
built-in providers, because of branch sync ([0072](0072-happy-soup-branch-sync.md)). So
`simply-core` doesn't change.

Deleting the source only makes sense once it has stopped being the default. GitLab refuses to delete
the default branch, and promotion is the point at which the team has moved on. So `--delete-source`
requires `--set-default`.

## Behavior

### Flag

| Flag              | Default | Meaning                                                                                                  |
| ----------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `--delete-source` | off     | After the new branch becomes the default, delete the source branch on the remote. Needs `--set-default`. |

In a terminal, the command already offers `--set-default` when it was left off and the VCS settings
resolve. If the lead says yes to that, or passed `--set-default`, it then also offers to delete the
source, with **No** as the default answer. The confirmation plan lists the deletion as its own line,
with the source's tip SHA.

### Order and checks

Before anything changes (in `assertOptions`):

- `deleteSource` without `setDefault` is an error: "Deleting the source branch needs setDefault, so
  it is no longer the default branch when it goes."
- A provider without `deleteBranch` is an error: "The `<kind>` provider doesn't support deleting
  branches."

The plan records the source's tip, `<remote>/<source>` as fetched, which is also the commit the new
branch is cut from. The deletion is the last remote step, after `setDefaultBranch` succeeds:

1. Read the source's tip on the remote again with `git ls-remote --heads`. If it has moved since the
   run started, someone pushed to the old release in the meantime. Their commits aren't on the new
   branch, so the branch is left alone with a warning, and the result reports `Not deleted`.
2. Call `deleteBranch`. A branch that is already gone counts as deleted, since both providers resolve
   without error then.
3. Drop the stale remote-tracking ref (`git update-ref -d refs/remotes/<remote>/<source>`), so the
   lead's next `roll-forward` doesn't see it before a `fetch --prune`.

The local branch named after the source, if there is one, is never deleted, since it may hold unpushed
work. When the lead started on it and it was deleted on the remote, the run ends on the new branch:
switching back, as this first shipped, stranded the lead on a branch that no longer exists on the
remote. In every other case (the lead started elsewhere, or the source wasn't deleted) the command
switches back to where the lead started.

If the platform refuses (most often because release branches are protected, which GitLab answers
with 403), the new branch is already pushed and promoted, so the run doesn't throw. It warns with the
platform's error and how to finish by hand, reports `Not deleted`, and the command exits 1. A refused
`setDefaultBranch` still throws as today, before any deletion is tried.

A dry run reports `Would delete`. A rejected commit reports `Not deleted`, as `defaultBranch` reports
`Not set`.

### Output

`CreateReleaseResult` gains:

```ts
/** The source branch on the remote, when deleting it was asked for. */
sourceBranch?: { status: 'Deleted' | 'Would delete' | 'Not deleted'; commit: string };
```

`commit` is the tip the source had, so a deleted branch can be put back. The command's line for it
says so:

```
Deleted release/v1.2.0 on origin (it was at 9ab31c0). To restore it: git push origin 9ab31c07…:refs/heads/release/v1.2.0
```

## Alternatives considered

- **Delete the source without `--set-default`.** This would work when the default is `main`, but then
  "after it is promoted" has no meaning, and on a project whose default is the source, GitLab refuses
  with an error that doesn't say why. Requiring promotion first keeps one simple rule.
- **Delete with `git push --delete` instead of the provider.** This needs no token, but it skips the
  platform's own checks and audit trail, and gives a less clear error for a protected branch. The
  provider call is also what branch sync already uses.
- **Delete by default with `--set-default`.** This removes a step for teams that never patch old
  releases. Rejected, because 0061 treats a patch on an older release branch as normal (a hotfix on
  `v1.2.0` while `v1.3.0` exists), and silently removing that branch is not recoverable without the SHA.
- **Throw when the deletion is refused.** The branch is already pushed and promoted by then, so
  throwing would hide that the main work succeeded. Reporting `Not deleted` with a non-zero exit code
  tells both people and scripts the truth.
- **Also delete the local source branch.** The lead is often on it, and it may hold work. Not ours to
  remove.

## Implementation plan

In `simply-plugins-core`, then released:

1. `createRelease.ts`: the `deleteSource` option, its checks in `assertOptions`, the tip recorded in
   `buildPlan`, and `deleteSourceBranch` after the default is set. `sourceBranch` on the result.
2. Tests in `test/release/createRelease.test.ts`, against the existing temp repos with a bare remote
   and a fake provider.
3. The `simply-project-core` README and docs-site guide.

Then in `simply-plugins`:

4. Bump `@simplysf/simply-project-core`, with its `minimumReleaseAgeExclude` entry.
5. `--delete-source`, the prompt, the plan line, the result line, and exit 1 on `Not deleted`.
   Messages, command tests, and `command-snapshot.json`. The command refuses `--delete-source` without
   `--set-default` itself: oclif's `dependsOn` counts `--set-default`'s default of `false` as passed, so
   it never fires.
6. READMEs, the release-branches concepts page, and the duplicate design doc.

## Testing

- **Options:** `deleteSource` without `setDefault`, and a provider without `deleteBranch`, both fail
  before any git command.
- **Integration:** deletion happens after `setDefaultBranch` (call order on the fake provider), with
  the source name; the remote-tracking ref is gone; `sourceBranch.commit` is the old tip.
- **Moved tip:** a commit pushed to the source between the plan and the deletion (pushed from the
  fake `setDefaultBranch`) leaves the branch alone and reports `Not deleted`.
- **Ending branch:** the new branch when the lead started on the deleted source; otherwise the start
  branch.
- **Refused:** a `deleteBranch` that throws reports `Not deleted` and still restores the start branch.
- **Dry run and declined:** `Would delete`, and no call.
- **Command:** `--delete-source` without `--set-default` is a flag error; the prompt is offered only
  when the default is being set; exit code 1 on `Not deleted`.

## Open questions

None.
