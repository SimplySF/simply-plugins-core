# 0082 — Shared git runner

**Status:** Implemented ([#365](https://github.com/SimplySF/simply-plugins-core/pull/365), first drafted in #360)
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

`executeGit(args, options?)` is the primitive. `options` is `{ cwd?, env?, untrustedUrl? }`. It runs
`git` through `execFile` with no shell. The environment is `process.env`, then `GIT_TERMINAL_PROMPT=0`,
then `options.env`. A git exit, including a non-zero one, resolves `{ stdout, stderr, all, exitCode }`,
untrimmed. `all` is both streams in the order they were printed, for hook output.

`untrustedUrl: true` puts these arguments ahead of `args`:

```text
-c protocol.allow=never
-c protocol.https.allow=always
-c protocol.ssh.allow=always
```

It is off by default. CI and release commands use the remotes the user or the CI platform configured,
and an `http://` GitLab or a local mirror worked before this change. `simply-project-init-core` clones a
URL that came from a hosting platform's response, so its runner turns it on.

It rejects only when there is no exit code: git couldn't start (`git failed to start (ENOENT).`, with
`code` kept), was killed, or printed more than 100 MB, the limit `execa` had. Each says which. No message
includes `args`, and Node's original error isn't attached, because it holds the command line.

`defaultGitRunner` is built on `executeGit`:

```ts
type GitRunner = (args: string[], options?: GitOptions & { trim?: boolean }) => Promise<string>;
```

`trim` defaults to true. A non-zero exit rejects with a `GitError`: stderr, else stdout (`git commit`
explains "nothing to commit" there), else `git <subcommand> failed (exit N).`. `simply-cicd-core`'s error
attribution ([0083](0083-external-error-attribution.md)) recognizes `GitError` by name.

`simply-project-init-core` deletes its `execFile` implementation. It re-exports `GitRunner`, and its
`defaultGitRunner` is the shared one with `untrustedUrl: true`. `gitAuthEnv`, `redactToken`, `cloneProject`, and
`commitAndPush` stay there. Its public runtime keys do not change.

`simply-cicd-core` and `simply-project-core` stop calling `execa('git', …)`. Calls that only need
trimmed stdout use `defaultGitRunner`. Calls that need a non-zero exit or the raw bytes use
`executeGit`:

| Caller                                                                        | Why `executeGit`                                                |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `gitSucceeds` in both packages                                                | A missing ref is exit 1, not a thrown error.                    |
| `readProjectAt`, happy-soup `readFileAt`, and `git show :1:sfdx-project.json` | The file bytes must keep their trailing newline.                |
| `commitWithHooks`, `restoreStart`, and the roll-forward merge                 | The exit code and stderr decide the result. Hook text is `all`. |
| `mergeText` (`git merge-file -p`)                                             | Exit 1 means a conflict and stdout is the merged text.          |

`git merge-file` exits 0 when the merge is clean and 1 through 127 when it conflicted. Both are
results. An exit below 0 or above 127 still throws.

`execa` stays a dependency of both packages. `simply-cicd-core` still uses it for `sf`, npm, and
the delta binaries. `simply-project-core` has no remaining `execa` call after this change, so that
dependency goes.

No `simply-plugins` change. `simply-package-core` does not switch. `buildCiCloneUrl` and
`buildAuthenticatedRemoteUrl` stay as they are. Step 5 is not in this change.

Tests that fetch and push a local bare repository run through `defaultGitRunner` itself, so they cover
what production runs.

## Behavior

| Call                                                                 | Result                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `executeGit(['status'], { cwd })`                                    | `{ stdout, stderr, all, exitCode }`.                                 |
| `defaultGitRunner(['status'], { cwd })`                              | Trimmed stdout. Non-zero exit rejects with stderr.                   |
| `defaultGitRunner(['show', ref + ':' + path], { cwd, trim: false })` | The file bytes, including a trailing newline.                        |
| `defaultGitRunner` with a token in `env`                             | A failure's message does not contain the token or `Command failed:`. |
| `git merge-file` through `executeGit`                                | Stdout is returned for exit 0 and for a conflict exit.               |
| Fetch or push of a local-path or `http://` remote                    | Works, as git's own rules allow.                                     |
| The same with `untrustedUrl: true`                                   | Refused by `protocol.allow=never`.                                   |
| `@simplysf/simply-project-init-core` `defaultGitRunner`              | https and ssh only, as before.                                       |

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

**Lock every call down to https and ssh, with an injectable runner for tests.** This was the first
draft. Rejected. It broke `http://` and local remotes for CI and release, where the URL isn't a
stranger's, and the injected test runner meant the lockdown itself was never exercised.

**Move CI tokens out of the remote URL in this change.** Rejected. `buildCiCloneUrl` and
`buildAuthenticatedRemoteUrl` are `VcsProvider` methods, and the remote CI writes still has the
token in it. This step stops the runner from copying argv into the error. It does not change those
URLs.

**Add `@simplysf/simply-core/git` and leave the root alone.** Rejected. The module has no import
side effect. Callers already import the root.

**Depend on `simple-git`.** Rejected in [0079](0079-core-boundary-cleanup.md).

## Implementation plan

1. Add `src/git/gitRunner.ts` and export `executeGit`, `defaultGitRunner`, `GitError`, and their types from
   `src/index.ts`.
2. Re-export the type and `defaultGitRunner` from `simply-project-init-core`. Delete its
   `execFile` body. Leave `gitAuthEnv` and `redactToken` there.
3. Replace `execa('git', …)` in `simply-cicd-core` and `simply-project-core` with `executeGit` or
   `defaultGitRunner`, using the table above. Remove `execa` from `simply-project-core` when
   nothing else imports it.
4. Recognize `GitError` in `simply-cicd-core`'s `errorSource.ts`.
5. Pin the new root keys in `simply-core`'s `test/index.test.ts`. `simply-project-init-core`'s
   key list stays the same.

## Testing

- `untrustedUrl` refuses a local path; without it, a real clone, fetch and push of one works.
- Exceeding the output limit, and a missing git, are each reported as what they are.
- A failed command whose environment contains a token does not include that token, or
  `Command failed:`, in the error.
- `git merge-file` conflict output is preserved.
- `simply-project-init-core`'s existing git tests pass against the re-exported runner, including
  the assertion that a failure is stderr rather than the command line.
- `pnpm --filter @simplysf/simply-core test`, plus `simply-project-init-core`,
  `simply-cicd-core`, and `simply-project-core`.

## Open questions

None.
