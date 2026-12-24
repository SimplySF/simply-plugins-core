# 0083 — Say when a reported error isn't from Simply CI/CD

**Status:** In progress — `simply-cicd-core` implemented; plugin pending
**Package:** `packages/simply-cicd-core`, then `packages/simply-cicd` in `simply-plugins`
**Date:** 2026-12-22

## Problem

Simply CI/CD mostly runs other things: Salesforce package installs and deploys, `git`, `npm`, Jest,
the GitLab and GitHub APIs, and a project's own deploy scripts. When one of them fails, we print its
error under our own prefix. A failed package install looks like this today:

```
✖ [SIMPLY-CICD] Failed to install packaged dependencies.
✖ [SIMPLY-CICD] PackageInstallError: Encountered errors installing the package! Installation errors: ...
Error (1): Encountered errors installing the package! Installation errors: ...
```

Nothing there says the failure is Salesforce's. Users read `[SIMPLY-CICD]` and report that the tool is
broken, when the fix is in their package, org or pipeline.

## Decision

Before printing an error that came from another tool, print one line naming that tool. The code that
calls the tool records where the error came from, and every place that reports an error reads that
record. The work is in `simply-cicd-core`, plus a small base command in the plugin for the final
`Error (1):` line, which the `sf` CLI prints and the library can't reach.

The wording follows npm's "This is probably not a problem with npm." It says "probably" on purpose: the
other tool reported the error, but we may have caused it, for example by passing it a wrong argument.

An error we can't place gets no line. Pointing users away from our own bug is worse than saying
nothing.

## Behavior

The same failure afterwards:

```
✖ [SIMPLY-CICD] This is probably not a problem with Simply CI/CD. The error below was reported by Salesforce package installation.
✖ [SIMPLY-CICD] Failed to install packaged dependencies.
✖ [SIMPLY-CICD] PackageInstallError: Encountered errors installing the package! Installation errors: ...
This is probably not a problem with Simply CI/CD. The error below was reported by Salesforce package installation.
Error (1): Encountered errors installing the package! Installation errors: ...
```

The line repeats before each separate report of the error (the step, the deploy stage banner, and the
final `sf` line), because people often copy only the end of a job log.

What doesn't change: the original error text, error class, `name`, `code`, exit code, and which
failures fail the job.

### What gets a line

| Source of the failure                                                                  | Named as                                      |
| -------------------------------------------------------------------------------------- | --------------------------------------------- |
| Installing package dependencies                                                        | `Salesforce package installation`             |
| Creating a package version, or reading its report                                      | `Salesforce packaging`                        |
| Org login                                                                              | `Salesforce authentication`                   |
| Creating or deleting a scratch org; permission set and license assignment; org queries | `Salesforce`                                  |
| Source deploy, including each component failure                                        | `the Salesforce deployment`                   |
| Apex test failures                                                                     | `the Salesforce Apex test run`                |
| A deploy-stage script (`bin/...`)                                                      | `the deploy script <name>/bin/<script>`       |
| Installing an `sf` plugin                                                              | `the Salesforce CLI`                          |
| LWC Jest                                                                               | `LWC Jest`                                    |
| Any other Salesforce API error: a query, a data load, a metadata or tooling call       | `the Salesforce API`                          |
| The UTAM compiler                                                                      | `the UTAM compiler`                           |
| Downloading or uploading an aer package                                                | `the aer package repository`                  |
| Any other program we start                                                             | its name: `git`, `npm`, `aer`, `flow-delta` … |
| GitLab and GitHub API calls                                                            | `the GitLab API`, `the GitHub API`            |
| A Teams webhook                                                                        | `the Teams webhook`                           |

A failure of the operation the user asked for counts, even when the tool itself worked: a failing Apex
test or a class that won't compile isn't a problem with the pipeline tooling.

### What doesn't

- Our own checks: bad flags, invalid `sfdx-project.json` or deploy config, deploy rules, the code
  coverage minimum, permission set drift, happy-soup branch rules.
- Checks `simply-package-core` makes before it calls Salesforce: `InvalidSubscriberPackageVersionIdError`,
  `InvalidPackage2IdError`, `TargetDevHubMissingError`, `ApiVersionTooLowError`,
  `PackageInstallCanceledError`.
- Likely bugs in our code: `TypeError`, `ReferenceError`, `RangeError`, `SyntaxError`, even when thrown
  while calling another tool. The exception is a `fetch` that never connected, which is a `TypeError`
  with the message `fetch failed`.
- A missing or unreadable local file, and a program that isn't installed: no tool ran to report anything.
  On Windows, `execa` 8 reports a missing program as an ordinary exit code from `cmd.exe`, not `ENOENT`,
  so it's recognized by `cmd.exe`'s "is not recognized" message. That only works when Windows is in
  English and the program's stderr is captured; otherwise the line is still printed.

The line names the program, never its arguments. A clone URL contains a token, so an error's command
line must not be copied into it.

### API

A new module, `src/errorSource.ts`, exported from the package root:

```ts
/** Runs `action`; if it throws, records `source` on the error and rethrows that same error. */
withErrorSource<T>(source: string, action: () => Promise<T>, options?: { ownErrors?: string[] }): Promise<T>;

/** The tool an error came from, or `undefined` if that isn't known. */
getErrorSource(error: unknown): string | undefined;

/** The line to print before the error, or `undefined`. */
describeErrorSource(error: unknown): string | undefined;

/** Logs that line, if there is one. Called right before the error is logged. */
logErrorSource(error: unknown): void;

/** Records `source` on an error we build from a tool's result, such as a failed deploy's status. */
setErrorSource<T extends Error>(error: T, source: string): T;
```

- The record is kept in a `WeakMap`, so it never appears in an error's printed or JSON form.
- The innermost record wins: `git` failing inside a deploy stage stays `git`.
- `getErrorSource` checks the record, then the error's shape, then its `cause`. The shapes are an `execa`
  error (which already names the program), a Salesforce API error (jsforce sets `errorCode` on every one),
  and the errors our GitLab and GitHub providers throw. They cover most call sites without touching them.
  The `cause` rule covers wrappers such as "Scratch org creation failed with a non-recoverable error".
- `BranchSyncTarget` gains an optional `errorSource`, because `syncEnvironmentBranches` returns a failed
  target's error as text for its caller to print.
- `ownErrors` lists error names to leave unrecorded, for the `simply-package-core` checks above.

### The `sf` line and `--json`

`simply-cicd` gets a `CicdCommand` base class, extended by all its commands, whose `catch` prints the
line to stderr and then calls `super.catch`. With `--json`, the line goes in the `warnings` array
instead, so the JSON stays valid and `message` stays the original text.

## Alternatives considered

- **Guess everything from the message or error name.** No call sites to change, but both we and Salesforce throw
  `SfError`, and wording changes between releases. It would sometimes blame Salesforce for our bugs.
- **Label everything we didn't throw deliberately as external.** Catches every case, and hides every
  real bug in Simply CI/CD behind "probably not our problem".
- **Say flatly "Not a Simply CI/CD error".** The first draft's wording. We know which tool reported the
  error, not who caused it, so it claims more than we know and could stop someone reporting a real bug.
- **Wrap in a new `ExternalToolError` class.** Changes the `name`, `code` and class that callers check
  today, such as `isScratchOrgLimitError` and `AssignmentError`. A breaking change for a message.
- **Prefix the error's own message.** Reaches the `sf` line without a plugin change, but alters text that
  pipelines may match, and repeats when an error is wrapped.
- **Do it only in the plugin's `catch`.** By then the `[SIMPLY-CICD]` lines have already been printed, and
  the failures we log without throwing (delta diffs, Jest) never get there.
- **Also label our own errors "This is a Simply CI/CD error".** Most are a project's configuration, so it
  would invite the same wrong bug reports.

## Implementation plan

1. `simply-cicd-core`: `src/errorSource.ts` and its exports.
2. Record the source where each tool is called: `sfPackages.ts`, `sfAuth.ts`, `sfOrg.ts`, `sfDeploy.ts`,
   `sfApex.ts`, `sfPlugins.ts`, `deploy/deployCommon.ts`, `build/lwcJest.ts`,
   `build/createPackageVersion.ts`, `build/publishAerPackage.ts`, `build/publishUtamPageObjects.ts` and
   `notify/sendNotification.ts`.
3. Call `logErrorSource` before each `logger.error` that reports a caught error, in `runDeployStage`'s
   failure banner, and before component and Apex test failures.
4. README, and a "Telling whose error it is" section in the site guide.
5. `simply-plugins`, after the release: bump `@simplysf/simply-cicd-core`, add `CicdCommand`, move every
   command onto it, use `logErrorSource` in the notify commands and `sfdx-dependabot`, and add a design doc
   there pointing here. Its current range, `^0.23.2`, doesn't include 1.x, so this bump also brings in
   the releases in between.

This overlaps with open PRs #362 and #365, which move `git` calls from `execa` to a shared runner (design
doc 0082 in those PRs; step 4 of [0079](0079-core-boundary-cleanup.md)). That runner throws a plain
`Error`, which the `execa` rule won't recognize. Whichever lands second wraps the runner in
`withErrorSource('git', …)`.

## Testing

- `errorSource`: the same error object is rethrown; innermost record wins; `execa` errors name only the
  program and never a token from the arguments; `cause` is followed, including a circular one; unknown
  errors, `ownErrors` and the built-in bug types return `undefined`; thrown non-objects don't crash.
- Package install: a `PackageInstallError` prints the line first; each `ownErrors` name prints none.
- Deploys, Apex tests, login, package version creation, scratch orgs, LWC Jest, deploy scripts and Teams
  webhooks: the source is recorded, and the line comes before the error where the module logs it.
- Our own checks (a Lightning login URL, a malformed webhook URL, an invalid deploy config): no line.
- `runDeployStage`: the line appears in the banner, and the error is rethrown unchanged.
- `test/index.test.ts`: the new exports.
- Plugin: the line is on stderr before `Error (1):`; with `--json`, stdout parses and the line is in
  `warnings`.

## Open questions

- **Wording.** Resolved: npm's style, "This is probably not a problem with Simply CI/CD."
- **Apex test and component failures.** Resolved: included, along with every error a Salesforce API
  reports. The line tells the user to look at the operation they ran, not the tool that ran it.
