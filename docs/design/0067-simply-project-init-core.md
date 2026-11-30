# 0067 — `@simplysf/simply-project-init-core`: creating a new project from a template

**Status:** Implemented. P1 shipped in `simply-gitlab-core` 0.14.0 (simply-gitlab#65), P2 and P3 in
`simply-package-core` 0.6.0 (#314). The consumer command in `simply-plugins` is a follow-up
**Package:** new `packages/simply-project-init-core`; prerequisites in `packages/simply-package-core`
and in `simply-gitlab`'s `simply-gitlab-core`
**Date:** 2026-11-30

## Problem

Starting a new Salesforce DX project in a GitLab-hosted org takes about seven manual steps:

1. Create the GitLab project from the org's template.
2. Wait for GitLab to finish importing the template.
3. Clone it.
4. Rename the template's placeholders (source directory, package name, scratch-def file) to the
   new package's.
5. Record the new project's id in `.sfdevrc.json`.
6. Apply the org's GitLab configuration baseline (branch protection, approvals, variables).
7. Register the 2GP unlocked package in the Dev Hub, and move its dependencies to their released
   versions.

A team's `init` command (`init.ts`, not part of this repo) already scripts all of this. It cannot be
reused as it stands:

- **It hard-codes one template's conventions.** `ref2gp`, `reference-2gp-app`,
  `ref2gp-enterprise-project-scratch-def.json`, `SFDX Package Project Template`, cutting `README.md`
  to two lines, and replacing `GITLAB_PROJECT_ID` in `gitlab.json` are all built in. Another template
  needs a fork. [0035](0035-simply-project-setup-core.md) already settled this for
  `simply-project-setup-core`: the engine is shared, and the opinions stay with the consumer.
- **It builds shell strings from user input.** Commands such as `sf package create --name "<name>"`,
  `git commit -m "setup of project <name>"`, and `git clone "<url>"` go through `execSync`. A
  package name, description, or notification username containing `"` breaks the command or runs
  another one. Only the interactive path validates the package name.
- **Its terminal UI is wired into each step.** `ora` spinners and `@clack/prompts` sit inside the
  steps, so nothing can run them without a terminal.
- **It shells out to the `sf` CLI** for package registration and the dependency update, so it needs
  an installed CLI with the `simply` plugin, and parses its JSON output.
- **It clones with no credentials.** It clones `http_url_to_repo` without the token it just used
  for the API, which fails or prompts in CI.
- **It reads several old environment variable names** (`GITLAB_TOKEN`, `GITLAB_WORKFLOW_TOKEN`,
  `GITLAB_PRIVATE_TOKEN`, …) that the `SIMPLY_` prefix ([0012 in simply-gitlab]) moved away from.

## Decision

Add `@simplysf/simply-project-init-core`: a library that runs the steps above with no terminal I/O
and no template conventions of its own. Like `simply-project-setup-core`, it is the reusable backend
for a command a consumer builds. That consumer supplies the template's customization rules, its
defaults, and its prompts and spinners. The `sf` command built from `init.ts` is a follow-up in
`simply-plugins` once this ships.

- **The hosting platform is configuration.** `initProject` talks to the platform only through a
  `ProjectHost` interface defined here (see "Hosting platforms" below). GitLab ships as
  `gitlabProjectHost`, built on `@simplysf/simply-gitlab-core`; GitHub, or any other platform, is
  another implementation of the interface, with no change to `initProject`.
- **In-process Salesforce work.** Package registration uses `@salesforce/packaging`'s
  `Package.create`, and the dependency update reuses `simply-package-core`'s version services, as
  `simply-cicd-core` moved to in-process work in #261. Nothing shells out to `sf`.
- **Git runs from argument arrays, never through a shell string**, with its own runner rather than
  `simply-package-core`'s `GitRunner`. That type passes only arguments, and the token must not be
  an argument (see "Cloning with credentials" below).

## Behavior

### One orchestrator, and each step exported

```ts
import { gitlabProjectHost, initProject } from '@simplysf/simply-project-init-core';

const result = await initProject({
  // Everything platform-specific: the GitLab instance and token, and the baseline to apply.
  host: gitlabProjectHost({
    gitlab: { url: 'https://gitlab.example.com', token }, // a GitLabConfig
    baselineConfigPath: '/work/gitlab.json', // optional
  }),
  project: {
    name: 'MYPF Billing App', // the consumer formats this
    path: 'billing-app',
    namespace: 'platform/salesforce/apps',
    template: 'platform/templates/sfdx-package',
    visibility: 'internal',
    description: '(Prefix: MYPF) billing-app',
  },
  targetDir: '/work/billing-app',
  customization: {
    // the consumer's template rules
    renames: [
      { from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' },
      {
        from: 'config/ref2gp-enterprise-project-scratch-def.json',
        to: 'config/mypf-enterprise-project-scratch-def.json',
      },
    ],
    replacements: [
      { path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' },
      { path: 'sfdx-project.json', search: 'reference-2gp-app', replace: 'billing-app' },
    ],
    transforms: [{ path: 'README.md', transform: () => '# billing-app\n' }],
  },
  commitMessage: 'chore: set up billing-app from the template',
  package: {
    // optional
    devHub: connection, // an authenticated Dev Hub Connection
    name: 'billing-app',
    path: 'sfdx-source/mypf',
    description: 'billing-app (MYPF)',
    errorNotificationUsername: 'releases@example.com',
    updateDependencies: 'released', // or 'latest', or omitted to leave them
  },
  membershipGroup: 'platform/salesforce', // optional
  onProgress: (event) => console.log(event.step, event.status), // optional
});
```

`initProject` runs the steps in this order, and each one is also exported for a command that wants
to compose its own flow:

| Step                     | Export                                                                 | Built on                                                               |
| ------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Check group membership   | `host.assertMembership` (GitLab: `assertGroupMembership`)              | `simply-gitlab-core` (prerequisite P1)                                 |
| Create from the template | `host.createFromTemplate` (GitLab: `createProjectFromTemplate`)        | `prepareProjectCreate`, `createProject`, then polling `getProject`     |
| Clone                    | `cloneProject`                                                         | this package's `GitRunner`, with the token in the environment (below)  |
| Customize                | `customizeTemplate`                                                    | the consumer's `renames`, `replacements`, and `transforms` (below)     |
| Record the project       | `writeSfDevRcVcs`                                                      | `.sfdevrc.json`'s `vcs` block ([0059](0059-sfdevrc-shared-config.md))  |
| Commit and push          | `commitAndPush`                                                        | this package's `GitRunner`                                             |
| Configure                | `host.configure` (GitLab: `applyProjectBaseline`)                      | `loadBaselineConfig`, `effectiveProject`, `planProject`, `applyTarget` |
| Update dependencies      | `updatePackageDependencies` (`mode` from `package.updateDependencies`) | `simply-package-core` (prerequisite P2)                                |
| Register the package     | `registerUnlockedPackage`                                              | `simply-package-core` (prerequisite P3)                                |
| Commit and push again    | `commitAndPush`                                                        | this package's `GitRunner`                                             |

The dependency update and the registration both change `sfdx-project.json`, and are committed and
pushed together as a second commit. `Package.create` rewrites that file itself and gets it wrong for a template whose directory
already names the package: it appends a second entry for the same path rather than updating the one
there, and re-serializes the whole file. `init.ts` worked around that by restoring the original and
adding only the alias, which loses the `package`/`versionNumber` fields a template without them
needs. `registerUnlockedPackage` restores the original text and adds the alias, plus `package`,
`versionName`, and `versionNumber` only where the directory lacks them, in the file's own indentation
and line endings. A directory that belongs to another package, and a name that already has an alias,
are refused before anything is created in the Dev Hub.

### Hosting platforms

Everything platform-specific sits behind one interface:

| `ProjectHost` member                   | Required | What it does                                                                                                                                   |
| -------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`, `host`                         | yes      | Recorded in `.sfdevrc.json` as `vcs.provider` (a `VcsProviderKind`) and `vcs.host` (omitted for the SaaS default).                             |
| `gitCredential`                        | yes      | `{ username, token }` for git over HTTPS: `oauth2` or `gitlab-ci-token` on GitLab, `x-access-token` on GitHub.                                 |
| `createFromTemplate(request, onWait?)` | yes      | Creates the project and returns once the template's content is in it, as a `HostedProject` (`key`, `pathWithNamespace`, `webUrl`, `cloneUrl`). |
| `assertMembership(group)`              | no       | Refuses a non-member before anything is created.                                                                                               |
| `configure(project)`                   | no       | Post-create configuration. A failure part-way is returned, not thrown.                                                                         |

- **`ProjectTemplateRequest` uses terms every platform has:** `name`, `path`, `namespace`,
  `template`, `visibility`, `description`. Anything only one platform has is an option of that
  platform's host: GitLab's template group, import timeout, and configuration baseline are
  `gitlabProjectHost` options, not `initProject` options.
- **Optional capabilities are explicit.** A `membershipGroup` given for a host without
  `assertMembership` is refused before anything is created, rather than skipping a check the caller
  asked for. A host without `configure` skips that step and reports it `skipped`.
- **`HostedProject.key`** is how the platform addresses the project (GitLab's numeric id, GitHub's
  `owner/repo`), the same meaning `VcsProject.key` has in `simply-core`, so it is what `.sfdevrc.json`
  records as `vcs.projectId`.

`gitlabProjectHost(options)` takes the `GitLabConfig`, and optionally `templateGroup`,
`baselineConfigPath`, `importTimeoutMs`, and `importPollIntervalMs`. Its steps stay exported on their
own (`assertGroupMembership`, `createProjectFromTemplate`, `applyProjectBaseline`) for a command that
composes its own flow.

### Customization rules

The consumer derives every value from its own inputs. Core applies them literally:

| Rule                                        | Effect                                                                                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `renames: [{ from, to }]`                   | Moves a file or directory. A `from` that doesn't exist is skipped and reported, not an error.                                                |
| `replacements: [{ path, search, replace }]` | Replaces every literal occurrence (no regex). A missing file is skipped and reported.                                                        |
| `transforms: [{ path, transform }]`         | `transform(content)` rewrites one named file, e.g. cutting `README.md` down. Named per file, so a hook can't rewrite files it didn't expect. |

- Every path is resolved under `targetDir`, and one that escapes it (`../`) is refused before
  anything is written.
- Renames run first, so replacements and transforms name the renamed paths.
- A rename never overwrites: a destination that exists is skipped and reported.
- Files keep their original line endings, since only the searched text is replaced.
- The result lists what was renamed, replaced, and skipped, so a template that has drifted from the
  rules shows up in the output instead of silently doing nothing.

### Cloning with credentials, without storing them

`cloneProject` runs `git clone -- <http_url_to_repo> <targetDir>`, and `commitAndPush` runs
`git push origin HEAD`, both with `Authorization: Basic <base64 of username:token>` set through git's
`GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0`/`GIT_CONFIG_VALUE_0` environment variables (git 2.31+). The
username comes from the host's `gitCredential`: `gitlabProjectHost` uses `oauth2`, or
`gitlab-ci-token` for a CI job token (`GitLabConfig.tokenKind`).

The draft of this doc put the header on the command line (`git -c http.extraHeader=...`) through
`simply-package-core`'s `GitRunner`. Implementing it showed two leaks: arguments are visible to other
users in a process listing, and that runner's error, when git writes nothing to stderr, is
`execFile`'s message, which is the whole command line. In the environment, the token reaches no
argument, no remote URL, no `.git/config`, and no error message. This package's runner reports a
failure with git's stderr, or `git <subcommand> failed (exit n)`, and errors from a caller-supplied
runner are redacted of the token before they are rethrown. A test asserts the token is absent from
every argument.

### Waiting for the import

A host's `createFromTemplate` returns only once the template's content has landed. GitLab answers
a template create as soon as the project exists, and imports the template in the background
([simply-gitlab 0008]), so `createProjectFromTemplate` polls `import_status` until it reads
`finished`. `failed` raises the import error, and a timeout (default 120 seconds, configurable)
raises an error that names the created project.

### Progress and results

No logging, spinners, or prompts. `onProgress` receives `{ step, status: 'started' | 'done' |
'skipped', detail? }` for each step. A consumer maps those events to its own spinner and log file.
`initProject` returns:

```ts
{
  membership?: string,                           // the host's description, e.g. 'Developer'
  project: { key, pathWithNamespace, webUrl, cloneUrl },  // a HostedProject
  targetDir,
  customization: { renamed, replaced, transformed, skipped },
  sfDevRc: { path, created, removedLegacyProjectId },
  setupCommit: { committed, sha? },
  configuration?: { applied, error?, failedSection? },  // the host's configure, e.g. GitLab's baseline
  dependencies?: PackageDependenciesManageResult[],
  package?: RegisterUnlockedPackageResult,       // from simply-package-core
  packageCommit?: { committed, sha? },
}
```

`writeSfDevRcVcs` also removes a template's legacy `gitlabProjectId`. `vcs` already wins over it, and
leaving it would make every command in the new project print a deprecation warning.

### Failures

- **Before the project exists** (bad input, failed membership check, a `membershipGroup` the host
  can't check, failed create): an error, and nothing has been created.
- **After it exists:** an `InitProjectError` that carries the partial result (project id and URL,
  and whether the clone and push happened) and the step that failed. Nothing is deleted
  automatically. Deleting a hosted project cannot be undone, so that decision stays with the user,
  and the error says which project to remove or finish by hand.
- **A non-empty `targetDir`** is refused before anything is created, not after the project
  exists, as `init.ts` does.
- **A configuration failure** is returned in `configuration` (with `failedSection`), not thrown.
  The project is usable; for GitLab's baseline, `simply gitlab config plan` shows what is left.
- **Package registration and dependency update** failures are thrown as an `InitProjectError`
  carrying everything that already happened.

### What `initProject` does not do

- Read environment variables or config files for its own options. The consumer builds the host,
  resolving e.g. the `GitLabConfig` with `resolveGitLabConfig`, and its defaults.
- Format the GitLab project name. `init.ts`'s `formatGitLabProjectName` (`my-team-app` →
  `MY Team App`) is a naming convention, so it belongs in the consumer command.
- Local-only setup with no GitLab project (`init.ts`'s `--skip-gitlab`). That is
  `customizeTemplate` plus `writeSfDevRcVcs` on an existing directory, which a consumer can call
  directly.

## Prerequisites

| #   | Repo / package                         | Change                                                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | `simply-gitlab` / `simply-gitlab-core` | **Shipped** in 0.14.0 (simply-gitlab#65): `getCurrentUser`, `getGroupMember`, and `checkGroupMembership`, which decides membership for every caller; exposed as `gitlab user view` and `gitlab group member check`                                                                                                                                                         |
| P2  | `simply-package-core`                  | `updatePackageDependencies({ connection, project, mode, selectVersion?, onDependency?, onStage? })`: the whole `package dependencies manage` loop, with `mode` `released`, `latest`, or `interactive` (the caller's `selectVersion` picks). Events instead of messages, so the command keeps only its text, spinner, and prompt and can move onto it unchanged in behavior |
| P3  | `simply-package-core`                  | `registerUnlockedPackage({ connection, project, name, path, … })`: `Package.create`, then a minimal `sfdx-project.json` edit (below)                                                                                                                                                                                                                                       |

P2 and P3 land in `simply-package-core`, not here, because registering a package and updating its
dependencies are package operations that other commands can reuse.

## Alternatives considered

**Port `init.ts` as it is.** It works for one template. Its conventions, shell strings, and terminal
UI are the three things that stop it being shared, so a port would carry all three into a library.

**Built-in defaults for the `ref2gp` template.** This would be shorter for that one template, and
would make every other template work around it. 0035 rejected this for `simply-project-setup-core`
for the same reason.

**Shell out to `sf`, with argument arrays.** That fixes the injection, but keeps a dependency on an
installed CLI and its plugin, and on parsing their JSON output.

**Store the token in the clone URL** (`https://oauth2:<token>@host/...`). This is simpler, and it
leaves the token in `.git/config` of a directory the user keeps. The header is not stored anywhere.

**GitLab-specific options on `initProject`.** The first version took a `GitLabConfig`, a template
group, and a baseline path directly. It worked, and it would have made a second platform a breaking
change to every caller. Those options now belong to `gitlabProjectHost`.

**Add `createFromTemplate` to `simply-core`'s `VcsProvider`.** It is the repo's existing provider
abstraction, and the earlier draft of this doc pointed there. It serves CI operations on repositories
that already exist (merge requests, branches, releases), and every provider would have to implement
project creation to stay conforming. `ProjectHost` keeps project creation with the one package that
needs it, and reuses `VcsProviderKind`, so the two agree on what a provider is called.

**Delete the GitLab project when a later step fails.** That would give a clean retry, and would be
the library's first irreversible action, taken without the user being asked.

## Implementation plan

1. P1 in `simply-gitlab`, released.
2. P2 and P3 in `simply-package-core`, with `simply-plugins`' `manage` command moved onto P2
   separately.
3. `packages/simply-project-init-core`: `customizeTemplate` and `writeSfDevRcVcs` first (local, no
   network), then `createProjectFromTemplate`, `cloneProject`, `commitAndPush`,
   `applyProjectBaseline`, `assertGroupMembership`, then `initProject`.
4. README, docs-site guide, and the `0026` consumer table.
5. Follow-up in `simply-plugins`: the command, with prompts, spinners, the `ref2gp` rules, and
   name formatting.

## Testing

- `customizeTemplate`: renames, literal replacements (with regex metacharacters in `search`),
  skipped entries reported, `../` refused, CRLF files kept CRLF.
- `writeSfDevRcVcs`: creates the block, merges into an existing file without touching other keys.
- GitLab steps against `simply-gitlab-core/testing`'s local server: the create body, import polling
  (`finished`, `failed`, timeout), and the membership check's 404. `gitlabProjectHost`: the recorded
  host, the git username for each token kind, the template group, and `configure` only with a baseline.
- A non-GitLab fake host: the same steps run, `.sfdevrc.json` records its kind and key, nothing
  reaches the GitLab server, and a `membershipGroup` it can't check is refused before anything is
  created.
- Git steps with a recording `GitRunner`: argument arrays only, the auth header present, and the
  token absent from every remote URL.
- `initProject`: step order, `onProgress` events, a non-empty `targetDir` refused before any request,
  and a failure after creation returning the partial result.

## Open questions

- **GitHub:** a `githubProjectHost` is a `ProjectHost` implementation: `POST
/repos/{template}/generate`, `x-access-token` for git, and organization or team membership. It
  waits for a GitHub consumer; nothing in `initProject` has to change for it.
- **Template defaults:** should `initProject` read the consumer's rules from a file in the template
  itself (e.g. `.sfdevrc.json`'s own `init` block), so a template carries its own rules? That would
  make one command serve several templates, at the cost of this package owning a config shape.
