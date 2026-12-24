---
title: simply-project-core
description: The primary functions of @simplysf/simply-project-core, with worked examples.
---

Logic for maintaining a Salesforce DX project's repository, run by a person from a local clone
rather than by a pipeline. It cuts release branches and rolls them forward. Full signatures and
types are in the [API reference](/api/simply-project-core/readme/).

```sh
npm install @simplysf/simply-project-core
```

It runs `git`, so `git` must be on the `PATH`.

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                         | Use                                                                           |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- |
| Cut the next release branch, with its version bumped | [`createRelease`](#cutting-a-release-branch)                                  |
| Merge each release branch into the next one          | [`rollForward`](#rolling-release-branches-forward)                            |
| Connect `createRelease` to GitHub or GitLab          | [`resolveReleaseVcs`](#publishing-the-release-and-setting-the-default-branch) |

## Rolling release branches forward

`rollForward` merges each release branch into the next higher one, such as `release/v1.1.0` into
`release/v1.2.0`. Each merge is a real merge commit with the target as its first parent, so the
source's version tags, like `v1.1.0.13`, stay reachable from the target. The target keeps its own
`versionNumber`, `versionName`, `ancestorVersion`, and `ancestorId` in `sfdx-project.json`, and
`packageAliases` becomes the union of both sides.

```ts
import { rollForward } from '@simplysf/simply-project-core';

const plan = await rollForward({ dryRun: true });
for (const hop of plan.hops) {
  console.log(`${hop.source} -> ${hop.target}: ${hop.status}`, hop.tags);
}
```

Without `dryRun`, it merges and pushes each hop in order. Pass `confirm` to ask once before anything
changes:

```ts
const result = await rollForward({
  message: 'chore: PROJ-123 roll {SOURCE} into {TARGET}',
  confirm: async (hops) => {
    console.log(`About to roll ${hops.length} branches.`);
    return true;
  },
});
```

## When it stops

A hop with status `Conflict` or `Commit rejected` stops the chain, with the merge still in progress
on a `roll-forward/<source>-to-<target>` branch. `conflictedFiles` or `commitError` says why. Resolve
the merge and run `git commit`, then call `rollForward` again: it picks up the finished merge,
verifies it, and carries on.

The function never force-pushes or pushes tags, and always runs the repository's commit hooks. If a
push is rejected because the target moved, it throws, and calling it again makes the merge afresh.

`noPush: true` stops after the first merge and leaves it on the roll branch, for teams that merge
through a merge request. Merge that request with a merge commit, because a squash or rebase loses
the tag history.

## Cutting a release branch

`createRelease` creates the next release branch on the remote, such as `release/v1.3.0` from
`release/v1.2.0`. It starts from the remote's copy of the source, never from local commits, and
commits one version bump to `sfdx-project.json`: `versionNumber` becomes `1.3.0.NEXT`, and the
version inside `versionName` is replaced in place. The commit runs the repository's hooks, and the
push never forces. If a pre-commit hook reformats files without restaging them, its changes are
amended into the same commit before the push. A hook that keeps changing files, or one that removes
the new version, stops the run before anything is pushed.

```ts
import { createRelease } from '@simplysf/simply-project-core';

const plan = await createRelease({ type: 'minor', dryRun: true });
console.log(`${plan.source} -> ${plan.branch}`);

await createRelease({ type: 'minor', confirm: async () => true });
```

A version that already has a branch is refused, under either label shape (`release/1.3` or
`release/v1.3.0`). A `patch` on an older line is allowed while newer releases exist, for hotfixes.

### Stepping by more than one

By default the chosen part of the version moves by one. A project that numbers releases in larger
steps sets `plugins.simply.release.increments` in `sfdx-project.json`:

```json
{
  "plugins": {
    "simply": {
      "release": { "increments": { "minor": 10 } }
    }
  }
}
```

Now a `minor` release of `release/v1.20.0` is `release/v1.30.0`, and `patch` and `major` still move
by one. The setting is read from the remote's copy of the source branch, like `versionNumber`, so
the new branch inherits it. Pass `increment` to override it for one call:

```ts
await createRelease({ type: 'major', increment: 2 }); // v1.4.2 -> v3.0.0
```

Each increment must be a whole number of at least 1. An invalid value in the file fails before
anything changes, naming the field and the branch it came from.

### Publishing the release and setting the default branch

With `createRelease: true`, it first publishes a GitLab or GitHub release for the version being
closed out. The release is published from the highest `v1.2.0.<build>` tag that is reachable from the
source and on the remote, and fallback tags are skipped. `releaseTag` picks a tag instead. With
`setDefault: true`, the new branch becomes the project's default after the push. `resolveReleaseVcs`
builds the provider from flags, `SIMPLY_VCS_*`, and `.sfdevrc.json`, and throws on a missing project
ID or token before anything changes.

```ts
import { createRelease, resolveReleaseVcs } from '@simplysf/simply-project-core';

const result = await createRelease({
  type: 'minor',
  createRelease: true,
  setDefault: true,
  vcs: resolveReleaseVcs({ token: process.env.SIMPLY_VCS_TOKEN }),
});
console.log(result.release?.status, result.release?.webUrl); // 'Created' or 'Already exists'
```

### Deleting the source branch

With `deleteSource: true` (which needs `setDefault: true`), the source branch is deleted on the remote
once the new branch is the default. It is left alone if anyone pushed to it during the run, since
those commits aren't on the new branch. `result.sourceBranch` reports `Deleted`, `Would delete`, or
`Not deleted`, with the `commit` the branch was at, so it can be put back:

```sh
git push origin <commit>:refs/heads/release/v1.2.0
```

If the platform refuses (usually because release branches are protected), the run still returns
`Created` with `sourceBranch.status` `Not deleted`, and logs a warning.

If you were on the source branch when it was deleted, you end on the new branch; otherwise you are
switched back to where you started. The local source branch is never deleted.

### When a hook rejects the commit

Nothing is pushed. The result's status is `Commit rejected`, with the hook's output in `commitError`,
and the bump is left staged on the new local branch. Commit it with an accepted message, then call
`createRelease` again from that branch: it finds the branch it was cut from and finishes the push. A
release that was already published is reported as `Already exists`.
