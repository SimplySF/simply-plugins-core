# 0068 — ALM issue links built from the provider and host

**Status:** Implemented (PR #318)
**Package:** `simply-cicd-core`, `simply-core` (consumed by `simply-cicd` in `simply-plugins`)
**Date:** 2026-12-01

## Problem

The notify commands (`simply cicd notify build`, `notify project`, `notify happy-soup`) link the
issue references they find in commit messages by appending each reference to `--alm-base-url`. The
caller has to know each tracker's URL shape: `https://jira.example.com/browse` for Jira, or
`https://gitlab.com/group/project/-/issues` for GitLab Issues. That knowledge belongs with the
`AlmProvider`, which already knows the tracker's reference format.

The VCS side already works this way. `--vcs-provider` plus `--vcs-host` (a bare hostname) is
enough, and the `VcsProvider` builds every URL. ALM settings should look the same.

A single base URL also can't work for `notify happy-soup` with GitLab Issues. That command lists
issues from several upstream repositories, and each repository has its own `/-/issues` path.

## Decision

Each `AlmProvider` builds its own issue-link base URL from a host and, for trackers that keep issues
per repository, a project path. The notify functions take `almHost` and `almProjectPath`, and the
`simply-cicd` notify commands get matching `--alm-host` and `--alm-project-path` flags.
`--alm-base-url` / `almBaseUrl` still works as an override but is deprecated.

`.sfdevrc.json` gets an `alm.host` field (`SIMPLY_ALM_HOST`), matching `vcs.host`
(`SIMPLY_VCS_HOST`).

## Behavior

### URL shapes

| `--alm-provider` | Link base                                | Example                                        |
| ---------------- | ---------------------------------------- | ---------------------------------------------- |
| `jira`           | `https://<host>/browse`                  | `https://jira.example.com/browse/ABC-123`      |
| `gitlab-issues`  | `https://<host>/<project-path>/-/issues` | `https://gitlab.com/group/project/-/issues/42` |

`<host>` is normally a bare hostname (`jira.example.com`), the same form as `--vcs-host`. A value
that already starts with `http://` or `https://` is used as given, and so is one that includes a
path (`jira.example.com/jira` for a Jira server under a context path). A trailing `/` is removed.

### Resolution

The first source that yields a link base wins:

1. `--alm-base-url` / `almBaseUrl`. **Deprecated.** It is used as given, and the command prints a
   deprecation warning.
2. The provider's URL built from `--alm-host` / `almHost` (`SIMPLY_CICD_ALM_HOST`).
3. `.sfdevrc.json`'s `alm.baseUrl` / `SIMPLY_ALM_BASE_URL`. **Deprecated.**
4. The provider's URL built from `.sfdevrc.json`'s `alm.host` / `SIMPLY_ALM_HOST`.
5. The provider's URL built from the repository the commits came from. Only GitLab Issues does this,
   because Jira's host has no relation to the repository.

If none of these yields a URL, references are shown without links, as they are today.

For GitLab Issues, each part falls back separately:

| Part         | Precedence                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| host         | `--alm-host` > `alm.host` > the commits' repository host > `gitlab.com`                                |
| project path | `--alm-project-path` (`SIMPLY_CICD_ALM_PROJECT_PATH`) > the commits' repository path > none (no links) |

The commits' repository is:

- `notify build` and `notify project`: the pipeline's own project, from GitLab CI's predefined
  `CI_SERVER_HOST` and `CI_PROJECT_PATH`.
- `notify happy-soup`: each upgraded package's origin project, the same `host` and `projectPath`
  already resolved to read its commits. Each package's issues link to that package's repository.

Jira ignores the project path and never falls back to the repository's host.

### Flags (`simply-cicd`)

| Flag                 | Env                            | Notes                                                   |
| -------------------- | ------------------------------ | ------------------------------------------------------- |
| `--alm-host`         | `SIMPLY_CICD_ALM_HOST`         | New. Hostname of the issue tracker.                     |
| `--alm-project-path` | `SIMPLY_CICD_ALM_PROJECT_PATH` | New. GitLab Issues only. Defaults to `CI_PROJECT_PATH`. |
| `--alm-base-url`     | `SIMPLY_CICD_ALM_BASE_URL`     | Deprecated. Still wins over `--alm-host`.               |
| `--alm-provider`     | `SIMPLY_CICD_ALM_PROVIDER`     | Unchanged.                                              |

## Alternatives considered

- **Remove `--alm-base-url` now.** This is cleaner, but it breaks every pipeline that sets
  `SIMPLY_CICD_ALM_BASE_URL` and needs a major release of both packages. We deprecate it now and
  remove it in the next major.
- **Fall back to the VCS host for Jira.** Jira is never served from the source-control host, so
  that would produce links that look right but go nowhere.
- **Use only a top-level `almProjectPath` for happy-soup.** One path can't cover upstream packages
  that live in different repositories. The flag still wins when it is set, for teams that keep all
  issues in one tracker project.
- **Pass the repository's host to Jira's `issueBaseUrl` and let it ignore the value.** The interface
  passes the repository separately (`repository`) so each provider decides whether it applies.
  Jira's implementation never reads it.

## Implementation plan

1. `simply-core`: `alm.host` in `almSectionSchema`, `SFDEVRC_ENV_VARS.almHost` (`SIMPLY_ALM_HOST`),
   the error-message mapping, the README env table, and the docs-site guide.
2. `simply-cicd-core` `alm/`: `AlmIssueTarget` type, `AlmProvider.issueBaseUrl(target)`, Jira and
   GitLab implementations, and shared `toAlmOrigin()` / `trimSlashes()` helpers in `alm/host.ts`.
   `trimSlashes()` scans by index instead of using a `/\/+$/` regex: CodeQL flagged that regex as
   polynomial on configured values with long runs of `/`.
3. `simply-cicd-core` `notify/`: `resolveAlmIssueBaseUrl(provider, settings, config, repository)`.
   `GetCommitStoriesOptions` gains `almHost`, `almProjectPath`, and `almRepository`, and
   `almBaseUrl` is marked `@deprecated`. `renderIssuesFromCommitLog` loads `.sfdevrc.json` once and
   resolves the keys and the link base from it.
4. Thread `almHost` / `almProjectPath` through `NotifyBuildOptions`, `NotifyProjectOptions`, and
   `NotifyHappySoupOptions`. Happy-soup passes each origin as `almRepository`.
5. `simply-cicd` (sibling repo, its design doc 0070): the new flags, moved with the existing ALM flags
   into a shared `src/common/notify/flags.ts`, a deprecation warning for `--alm-base-url`, `messages/*.md`,
   the README, and a dependency bump.

Shipped in `@simplysf/simply-core` 1.11.0 and `@simplysf/simply-cicd-core` 0.19.0 (PR #318). The
`simply-cicd` side is SimplySF/simply-plugins#173.

## Testing

- `jira.test.ts` / `gitlabIssues.test.ts`: `issueBaseUrl` for a bare host, a host with a scheme, a
  host with a trailing slash or context path, a missing host (Jira: `undefined`), and GitLab's
  `gitlab.com` default and repository fallback.
- `almLinks.test.ts`: each row of the precedence list, including both deprecated sources.
- `getCommitStories.test.ts`: links are rendered from `almHost` with no `almBaseUrl`, and the
  GitLab project path comes from `CI_PROJECT_PATH`.
- `happySoupNotification.test.ts`: GitLab Issues links use each package's origin project.
- `sfDevRc.test.ts`: `SIMPLY_ALM_HOST` maps to `alm.host`.
- `host.test.ts`: `trimSlashes()` and `toAlmOrigin()`, including a 100,000-slash input.

## Open questions

- When should `--alm-base-url`, `alm.baseUrl`, and `SIMPLY_ALM_BASE_URL` be removed? Proposed: the
  next major release of `simply-cicd`.
