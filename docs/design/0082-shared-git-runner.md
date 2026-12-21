# 0082 — Shared git runner

**Status:** Implemented ([#360](https://github.com/SimplySF/simply-plugins-core/pull/360))
**Package:** `packages/simply-core`; callers in `packages/simply-project-init-core`,
`packages/simply-cicd-core`, and `packages/simply-project-core`
**Date:** 2026-12-21

## Problem

[0079](0079-core-boundary-cleanup.md) step 4 is one git runner. Three packages shell out to `git`
on `PATH`, and they do not do it the same way.

`simply-project-init-core` injects a `GitRunner`. `defaultGitRunner` uses `execFile` with no shell,
prepends `protocol.allow=never` plus `protocol.https.allow=always` and `protocol.ssh.allow=always`,
sets `GIT_TERMINAL_PROMPT=0`, and rejects with git's stderr. The error text is not `execFile`'s
`Command failed: git …` line, so a credential passed in the environment is not copied into the
error from the argument list. `gitAuthEnv` puts the token in `GIT_CONFIG_*` variables, not in argv.

`simply-cicd-core` and `simply-project-core` call `execa('git', args)`. That has no protocol
lockdown. On failure, `execa` rejects with `Command failed: git …` and the arguments. CI clone and
remote URLs are built by `VcsProvider.buildCiCloneUrl` and `buildAuthenticatedRemoteUrl`, which
embed the token in the URL (`https://oauth2:<token>@host/…` and the GitHub `x-access-token` form).
A failed clone can therefore put the token in the error.

`simply-package-core` has a third `defaultGitRunner`. It is not the same function. Its `GitRunner`
type has no `env`. Every command sets `protocol.ext.allow=never` and turns submodule recursion off.
`protocol.allow=never` is added only for a URL taken from another project's file. Failures reject
with `error.message`, which is the `Command failed:` line. It also sets `GIT_SSH_COMMAND` to ssh
batch mode unless the user already configured ssh.

Counted on 2026-12-21 against `main` at `d6e0def`. `@simplysf/simply-core` is 1.14.0.

`simply-plugins` does not import `GitRunner` or `defaultGitRunner`.

## Decision

Add `executeGit` and `defaultGitRunner` to `@simplysf/simply-core`, in `src/git/gitRunner.ts`,
exported from the package root. The module does not import `@simplysf/simply-gitlab-core` and does
not register a VCS provider. No subpath. The root export is additive.

`executeGit(args, options?)` is the primitive. `options` is `{ cwd?, env? }`. It runs `git` through
`execFile` with no shell, `maxBuffer` of 16 MiB, and these arguments ahead of `args`:

```text
-c protocol.allow=never
-c protocol.https.allow=always
-c protocol.ssh.allow=always
```

The environment is `process.env`, then `GIT_TERMINAL_PROMPT=0`, then `options.env`. A git exit,
including a non-zero one, resolves `{ stdout, stderr, exitCode }` with both streams untrimmed. A
failure to start git rejects. The rejection message is git's stderr when there is any, otherwise
`git failed to start`. It is never `Command failed:`, and it never includes `args`.

`defaultGitRunner` is the `GitRunner` `simply-project-init-core` publishes today, implemented on
`executeGit`:

```ts
type GitRunner = (
  args: string[],
  options?: { cwd?: string; env?: Record<string, string>; trim?: boolean },
) => Promise<string>;
```

`trim` defaults to true, which is what the current runner does. A non-zero exit rejects with
stderr, or `git <subcommand> failed (exit N).` when stderr is empty. The same text the current
runner produces.

`simply-project-init-core` deletes its `execFile` implementation and re-exports `GitRunner` and
`defaultGitRunner` from `@simplysf/simply-core`. `gitAuthEnv`, `redactToken`, `cloneProject`, and
`commitAndPush` stay there. Its public runtime keys do not change.

`simply-cicd-core` and `simply-project-core` stop calling `execa('git', …)`. Calls that only need
trimmed stdout use `defaultGitRunner`. Calls that need a non-zero exit or the raw bytes use
`executeGit`:

| Caller                                                                        | Why `executeGit`                                                 |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `gitSucceeds` in both packages                                                | A missing ref is exit 1, not a thrown error.                     |
| `readProjectAt`, happy-soup `readFileAt`, and `git show :1:sfdx-project.json` | The file bytes must keep their trailing newline.                 |
| `commitWithHooks`, `restoreStart`, and the roll-forward merge                 | The exit code and stderr decide the result. Hook text is stderr. |
| `mergeText` (`git merge-file -p`)                                             | Exit 1 means a conflict and stdout is the merged text.           |

`git merge-file` exits 0 when the merge is clean and 1 through 127 when it conflicted. Both are
results. An exit below 0 or above 127 still throws.

`execa` stays a dependency of both packages. `simply-cicd-core` still uses it for `sf`, npm, and
the delta binaries. `simply-project-core` has no remaining `execa` call after this change, so that
dependency goes.

No `simply-plugins` change. `simply-package-core` does not switch. `buildCiCloneUrl` and
`buildAuthenticatedRemoteUrl` stay as they are. Step 5 is not in this change.

`createRelease`, `rollForward`, and the happy-soup branch helpers gain an optional `git?: GitRunner`,
defaulting to `defaultGitRunner`. Their tests that fetch a local bare repo pass a runner that runs
real git without the protocol block. Production callers omit it. Other git call sites call the
shared functions directly. Local commands (`status`, `commit`, `tag`, `show`, `merge`) do not open
a transport, so the lockdown does not change them.

A remote whose URL is a local path or `file://` is refused. `https` and `ssh` still work. That is
the project-init lockdown, applied to CI and release.

## Behavior

| Call                                                                 | Result                                                                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `executeGit(['status'], { cwd })`                                    | `{ stdout, stderr, exitCode }`. The argv git sees starts with the three `-c` protocol settings. |
| `defaultGitRunner(['status'], { cwd })`                              | Trimmed stdout. Non-zero exit rejects with stderr.                                              |
| `defaultGitRunner(['show', ref + ':' + path], { cwd, trim: false })` | The file bytes, including a trailing newline.                                                   |
| `defaultGitRunner` with a token in `env`                             | A failure's message does not contain the token or `Command failed:`.                            |
| `git merge-file` through `executeGit`                                | Stdout is returned for exit 0 and for a conflict exit.                                          |
| Fetch or push of a local-path remote through `defaultGitRunner`      | Refused by `protocol.allow=never`.                                                              |
| `@simplysf/simply-project-init-core` `defaultGitRunner`              | The same function as `@simplysf/simply-core`.                                                   |

The version bump is a minor of `@simplysf/simply-core`, in the normal release, not in this change.

## Alternatives considered

**Make `simply-package-core` use this runner in the same change.** Rejected. Its published
`GitRunner` has no `env`, its lockdown is `protocol.ext.allow=never` plus submodules on every
command and `protocol.allow=never` only for a third-party URL, and its error is `error.message`.
Pointing it at this runner would change that package's public behavior. [0079](0079-core-boundary-cleanup.md)
does not list it in step 4.

**Keep one `Promise<string>` function and express every caller as try/catch.** Rejected.
`git merge-file -p` returns the conflicted text on exit 1. A throw that keeps only stderr drops
that text. `git show` of a file is the same class of problem if the runner trims.

**Allow `file://` in the shared runner.** Rejected. `simply-project-init-core` omits
`protocol.file.allow` so a clone URL cannot name a local path. Adding it here would weaken that
runner, because project init switches to this function. Tests that need a local bare repo inject a
runner instead.

**Move CI tokens out of the remote URL in this change.** Rejected. `buildCiCloneUrl` and
`buildAuthenticatedRemoteUrl` are `VcsProvider` methods, and the remote CI writes still has the
token in it. This step stops the runner from copying argv into the error. It does not change those
URLs.

**Add `@simplysf/simply-core/git` and leave the root alone.** Rejected. The module has no import
side effect. Callers already import the root. [0081](0081-simply-core-vcs-subpath.md) used a
subpath because the root import was loading GitLab.

**Depend on `simple-git`.** Rejected in [0079](0079-core-boundary-cleanup.md).

## Implementation plan

1. Add `src/git/gitRunner.ts` and export `executeGit`, `defaultGitRunner`, and `GitRunner` from
   `src/index.ts`.
2. Re-export the type and `defaultGitRunner` from `simply-project-init-core`. Delete its
   `execFile` body. Leave `gitAuthEnv` and `redactToken` there.
3. Replace `execa('git', …)` in `simply-cicd-core` and `simply-project-core` with `executeGit` or
   `defaultGitRunner`, using the table above. Remove `execa` from `simply-project-core` when
   nothing else imports it.
4. Add optional `git` to `createRelease`, `rollForward`, and the happy-soup branch helpers. Point
   the local-bare-repo tests at a runner without the protocol block.
5. Pin the new root keys in `simply-core`'s `test/index.test.ts`. `simply-project-init-core`'s
   key list stays the same.

## Testing

- `executeGit` invokes git with the three protocol `-c` arguments ahead of the caller's args.
- A failed command whose environment contains a token does not include that token, or
  `Command failed:`, in the error.
- `git merge-file` conflict output is preserved.
- `simply-project-init-core`'s existing git tests pass against the re-exported runner, including
  the assertion that a failure is stderr rather than the command line.
- `pnpm --filter @simplysf/simply-core test`, plus `simply-project-init-core`,
  `simply-cicd-core`, and `simply-project-core`.

## Open questions

None.
