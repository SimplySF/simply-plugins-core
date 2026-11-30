# 0066 — The GitLab VCS provider on `@simplysf/simply-gitlab-core`

**Status:** Implemented
**Package:** `packages/simply-core`
**Date:** 2026-11-30

## Problem

`GitLabProvider` (`simply-core/src/vcs/gitlab.ts`) talks to GitLab with about 130 lines of
hand-rolled `fetch`, and that plumbing has gaps:

- **No timeout.** A GitLab instance that accepts the connection and then stalls hangs a pipeline
  job until the CI runner kills it.
- **No retries.** A single 502 or 429 from gitlab.com fails a deploy or release job outright.
- **Errors are plain `Error`s with the status inside the text.** `branchExists` and `findRelease`
  decide "missing" with `message.includes('404')`. The default-branch retry (#300) matches a regex
  over the formatted message.
- **Pagination is its own loop.** It stops on a short page and does not guard against a proxy that
  pins `X-Next-Page`.

The sibling `simply-gitlab` repo already solves all of this in `@simplysf/simply-gitlab-core`,
which also powers the `simply gitlab` CLI and its MCP server. Its 0.12.0 release
([simply-gitlab#63](https://github.com/SimplySF/simply-gitlab/pull/63)) added what this provider
was missing: `JOB-TOKEN` auth, compare, raw file reads, single-branch and single-release lookups,
merge-status rechecks, full group project listings, and writes that are not resent after an
ambiguous failure.

## Decision

`simply-core` depends on `@simplysf/simply-gitlab-core` (`^0.12.0`, which has no runtime
dependencies of its own). `GitLabProvider` keeps its `VcsProvider` contract, its response
normalizers, its URL builders, and its merge-status mapping. Every HTTP call goes through one
`GitLabClient`. Nothing outside `gitlab.ts` changes, because every caller reaches GitLab through
`createVcsProvider`.

## Behavior

### Configuration

| `VcsProviderOptions` | Becomes                                                 |
| -------------------- | ------------------------------------------------------- |
| `host`               | `url: https://<host>`                                   |
| `apiUrl`             | `url`: the same URL with its trailing `/api/v4` removed |
| `token`              | `token`                                                 |
| `tokenKind`          | `tokenKind`; `'job'` is sent as `JOB-TOKEN`             |

An `apiUrl` that does not end in `/api/v4` is refused when the provider is built. GitLab serves
every API from that path, so any other value would make every request 404. `provider.apiUrl` and
`provider.host` read exactly as before. `deltaRunner` passes `apiUrl` on to a child process, and
`sfdx-dependabot` supplies one from `--vcs-api-url`.

### Method mapping

| `VcsProvider` method                                                | Client call                                                             | Change                                                                                                                                                   |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `listProjects`                                                      | `listGroupProjects(group, ∞, { simple: false, includeArchived: true })` | Projects shared into the group from elsewhere are no longer listed; throws if the client's page cap (10,000) is hit rather than returning a partial list |
| `getFileContent`                                                    | `getRawFile`                                                            | —                                                                                                                                                        |
| `compareRefs`                                                       | `compare`                                                               | —                                                                                                                                                        |
| `branchExists`                                                      | `getBranch`; `false` on `HttpError.status === 404`                      | Decided by status, not text                                                                                                                              |
| `createBranch`                                                      | `createBranch`                                                          | —                                                                                                                                                        |
| `commitFile`                                                        | `createCommit`                                                          | Not resent after a 5xx, reset, or timeout (see below)                                                                                                    |
| `findOpenMergeRequest`, `findMergeRequests`                         | `listMergeRequests`                                                     | —                                                                                                                                                        |
| `createMergeRequest`, `updateMergeRequest`, `markMergeRequestReady` | `createMergeRequest` / `updateMergeRequest`                             | —                                                                                                                                                        |
| `getMergeRequest`                                                   | `getMergeRequest`                                                       | —                                                                                                                                                        |
| `getMergeability`                                                   | `getMergeRequest(…, { recheckMergeStatus: true })`                      | —                                                                                                                                                        |
| `mergeMergeRequest`                                                 | `mergeMergeRequest`                                                     | —                                                                                                                                                        |
| `getProjectVariables`                                               | `listVariables`                                                         | Reads every page (it read only the first 20 before); still `[]` on any failure                                                                           |
| `findRelease`                                                       | `getRelease`; `undefined` on status 404                                 | Decided by status, not text                                                                                                                              |
| `createRelease`                                                     | `createRelease`                                                         | —                                                                                                                                                        |
| `setDefaultBranch`                                                  | `updateProject`                                                         | Retry decided by status 400 plus GitLab's message, not by our own error text                                                                             |

### What callers will notice

- **Retries, a timeout, and `Retry-After`.** Every call except `commitFile` is retried on 429, 5xx,
  and transient socket errors, with backoff, up to three attempts. Every call has a 30-second
  deadline.
- **`commitFile` is not resent** after a failure that may have reached GitLab. A commit has no
  natural key, so a resend could make a second one. That failure is an error with
  `maybeApplied: true`.
- **Error text changes.** `GitLab API error: 404 Not Found - {…}` becomes
  `GET /api/v4/projects/… failed (404). {…}`, and the error is a typed `HttpError`, `AuthError`, or
  `NetworkError` from `@simplysf/simply-gitlab-core`, carrying `status` where there is one. Callers
  that still look for the status in the text keep working, because it is still there:
  `dependabotRun`'s `includes('404')` and `mergeReleaseMergeRequest`'s `/\b409\b/`. Response bodies
  in messages are flattened onto one line, with control characters stripped.

## Alternatives considered

**Use only `HttpTransport` and keep our own endpoint paths.** This was the plan before 0.12.0,
because the client lacked half the endpoints and `JOB-TOKEN`. Now that the client has them, keeping
our own paths would leave two definitions of each endpoint to drift apart.

**Move `GitLabProvider` into its own package and register it from there.** This would keep
`simply-gitlab-core` out of the install of a GitHub-only user. It would also make every consumer
import a second package just to get GitLab support. The dependency is small and has no runtime
dependencies of its own, so the move is not worth that churn now. `registerVcsProvider` keeps the
move possible later.

**Wrap the new errors to keep the `GitLab API error:` text.** That would hide the typed `status`
behind a plain `Error`, and that status is what this change is meant to give callers.

## Implementation plan

1. `simply-core/package.json`: add `@simplysf/simply-gitlab-core`.
2. `simply-core/src/vcs/gitlab.ts`: build the client in the constructor, and re-implement each
   method on it.
3. `simply-core/test/vcs/gitlab.test.ts`: move from a stubbed `fetch` to `simply-gitlab-core`'s
   `startTestServer`, so the real transport runs.
4. The README's VCS section and this doc's index row.

## Testing

The existing cases keep their intent, re-pointed at a local HTTP server. New cases cover:
`apiUrl` mapping and refusal; `listProjects` asking for full, archived-inclusive listings;
`branchExists`/`findRelease` deciding by status; `getMergeability` sending the recheck; `commitFile`
sent once after a 502, with `maybeApplied` set; and the default-branch retry deciding by status
plus message.
