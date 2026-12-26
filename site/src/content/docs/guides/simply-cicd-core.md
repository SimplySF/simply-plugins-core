---
title: simply-cicd-core
description: The primary functions of @simplysf/simply-cicd-core, with worked examples.
---

Salesforce CI/CD pipeline stages (build, deploy, notify, sfdx-dependabot), ALM issue linking (Jira,
GitLab Issues) and VCS API clients (GitHub, GitLab) — the library layer behind `@simplysf/simply-cicd`,
published separately so it can be imported directly without pulling in the CLI framework. Full
signatures and types are in the [API reference](/api/simply-cicd-core/readme/).

```sh
npm install @simplysf/simply-cicd-core
```

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                               | Use                                                                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a scratch org for a build                           | [`createScratchOrg`](#building-and-testing-in-a-scratch-org)                                                                                                                                |
| Prepare that scratch org and run its Apex tests            | [`installDependencies`](#building-and-testing-in-a-scratch-org), [`pushToScratch`](#building-and-testing-in-a-scratch-org), [`runScratchApexTests`](#building-and-testing-in-a-scratch-org) |
| Create a package version and tag it                        | [`createPackageVersion`](#creating-a-package-version)                                                                                                                                       |
| Run a deploy stage for a single-package project            | [`deployProject`](#deploying)                                                                                                                                                               |
| Run a deploy stage for a multi-package (happy-soup) org    | [`deployHappySoup`](#deploying)                                                                                                                                                             |
| Post a build result to Microsoft Teams                     | [`sendBuildNotification`](#sending-a-build-notification)                                                                                                                                    |
| Open a happy-soup release                                  | [`createReleaseBranch`](#opening-a-happy-soup-release)                                                                                                                                      |
| Merge a happy-soup release after production                | [`mergeReleaseMergeRequest`](#merging-a-happy-soup-release-after-production)                                                                                                                |
| Bring environment branches up to date with production      | [`syncEnvironmentBranches`](#syncing-environment-branches-after-production)                                                                                                                 |
| Find and link the Jira or GitLab issues in commit messages | [`createAlmProvider`](#linking-commits-to-alm-issues)                                                                                                                                       |

## Running a pipeline stage

Every `sf simply cicd` stage is a function here. It takes the camelCase equivalent of the command's flags,
logs its progress to the console, and throws when it fails. Orgs are given by alias, so log in to them
earlier in the job. `git` must be on `PATH` for the stages that tag, clone, or diff.

### Building and testing in a scratch org

`createScratchOrg` tries each Dev Hub in turn until one has room, and records the org in
`SCRATCH_ORG_INFO.json`. The later stages read that file, so they can run in separate jobs if you keep it as an
artifact. It can hold a refresh token for the org, so restrict who can download it and let it expire soon.

```ts
import {
  createScratchOrg,
  deleteScratchOrg,
  installDependencies,
  pushToScratch,
  runScratchApexTests,
} from '@simplysf/simply-cicd-core';

await createScratchOrg({ scratchDefinitionFile: 'config/project-scratch-def.json' }, ['my-dev-hub']);
try {
  await installDependencies({ retryAttempts: 2 });
  await pushToScratch({});
  await runScratchApexTests({});
} finally {
  await deleteScratchOrg({}, 'my-dev-hub');
}
```

If the Dev Hub was logged in with JWT, pass `jwtKeyFile` to the stages between create and delete.

### Creating a package version

Builds a version of the default package directory, checks its code coverage, and pushes a git tag for it. It
does nothing in a merge request pipeline, or outside a release branch unless `alwaysCreatePackage` is set.

```ts
import { createPackageVersion } from '@simplysf/simply-cicd-core';

await createPackageVersion({
  packagingDevhub: 'my-dev-hub',
  vcsProvider: 'gitlab',
  projectAccessToken: process.env.PROJECT_ACCESS_TOKEN!,
  ciCommitRefName: process.env.CI_COMMIT_REF_NAME!,
  ciCommitSha: process.env.CI_COMMIT_SHA!,
  ciPipelineId: process.env.CI_PIPELINE_ID!,
  ciPipelineSource: process.env.CI_PIPELINE_SOURCE,
  ciPipelineUrl: process.env.CI_PIPELINE_URL!,
  ciProjectPath: process.env.CI_PROJECT_PATH!,
});
```

### Deploying

`deployProject` deploys a repository that holds one package. `deployHappySoup` deploys an org built from many
packages. `stage` picks the step to run:

```ts
import { deployHappySoup, deployProject } from '@simplysf/simply-cicd-core';

await deployProject({
  stage: 'install-packaged',
  alias: 'uat',
  ciJobToken: process.env.CI_JOB_TOKEN!,
  vcsProvider: 'gitlab',
  deployConfigFile: 'config/deploy.json',
});

await deployHappySoup({
  stage: 'install-packaged',
  alias: 'uat',
  vcsProvider: 'gitlab',
  // Both are only needed for post-install scripts.
  sourceBranchName: 'release/2026-10-19',
  ciJobToken: process.env.CI_JOB_TOKEN,
});
```

`install-packaged` runs `bin/postInstall.sh` from a package's repository right after that package and before the
next one, for every deployment that sets `"postInstall": true` in the deployment config. A project's own package
needs no entry. The script runs on every deployment, also when its package was already installed, so it must be
safe to repeat. A retry runs a failed script again.

The `pre-install` stage runs `bin/preInstall.sh`, for work that has to happen before packages install, such as
releasing metadata from the package that owns it. Run it between `pre-destructive` and `install-packaged`.
`deployProject` runs the repository's own script. For other repositories, set `"preInstall": true` in the
deployment config:

```ts
await deployProject({
  stage: 'pre-install',
  alias: 'uat',
  ciJobToken: process.env.CI_JOB_TOKEN!,
  vcsProvider: 'gitlab',
});
```

The scripts' arguments and working directory are described in
[the stage script contract](https://simplysf.github.io/simply-plugins/cicd/concepts/stage-scripts/).

### Sending a build notification

Posts a card to Microsoft Teams for a failed or canceled job, or for a job that created a package version. Any
other result sends nothing.

```ts
import { sendBuildNotification } from '@simplysf/simply-cicd-core';

await sendBuildNotification({
  debug: false,
  teamsWebhookUrl: [process.env.TEAMS_WEBHOOK_URL!],
  ciJobStatus: process.env.CI_JOB_STATUS,
  ciJobName: process.env.CI_JOB_NAME,
  ciPipelineUrl: process.env.CI_PIPELINE_URL,
  ciProjectTitle: process.env.CI_PROJECT_TITLE,
  almProvider: 'jira',
  almProjectKey: 'PROJ',
});
```

## Opening a happy-soup release

`createReleaseBranch` cuts `release/<date>` from the remote's copy of the production branch, commits
the deployment steps and config files copied from their templates in one commit, pushes, and opens a
draft merge request back into production. The config file goes to the path `determineDeployConfigFile`
derives from the branch, so the deploy stages pick it up. `stageReleaseBranch` starts a
`<team>/<app>/<name>` branch for work headed into a release.

```ts
import { createReleaseBranch, resolveHappySoupVcs, stageReleaseBranch } from '@simplysf/simply-cicd-core';

const result = await createReleaseBranch({
  date: '2026-10-19',
  vcs: resolveHappySoupVcs({ token: process.env.SIMPLY_VCS_TOKEN }),
});
console.log(result.status, result.files, result.mergeRequest?.webUrl);

await stageReleaseBranch({ team: 'platform', app: 'core', name: 'PROJ-1058', baseBranch: result.branch });
```

Both read `config/release.json` (searched upward to the repository root), refuse a dirty working tree
before changing anything, and never force a checkout. Pass `dryRun: true` to get the plan without
changing anything. If the branch is already on the remote, it is checked out instead, and
`createReleaseBranch` opens the merge request if it's missing, so a re-run finishes a failed one.

## Merging a happy-soup release after production

Once the production `deployment-close-out` has run, `mergeReleaseMergeRequest` merges the release's
merge request into production. It refuses to merge anything that wasn't deployed. The merge request's
head must be the deployed commit, or that commit plus close-out's `[skip ci]` commits. Anything pushed
to the release branch mid-deploy stops the merge.

```ts
import { createVcsProvider, mergeReleaseMergeRequest } from '@simplysf/simply-cicd-core';

const result = await mergeReleaseMergeRequest({
  vcs: {
    provider: createVcsProvider('gitlab', { token: process.env.PROJECT_ACCESS_TOKEN! }),
    project: 'group/project',
  },
  sourceBranch: 'release/2026-10-19',
  targetBranch: 'environment/production',
  deployedSha: process.env.CI_COMMIT_SHA!,
});
console.log(result.status); // 'Merged', 'Would merge' (dryRun), or 'Already merged'
```

A draft is marked ready first. The merge passes the checked head SHA, so the platform refuses it if
the branch moves. If approvals, required checks, conflicts, or open threads block the merge, it fails
with a message naming what to fix. The `[skip ci]` close-out commit never runs a pipeline, so GitLab's
"Pipelines must succeed" also needs "Skipped pipelines are considered successful".

## Syncing environment branches after production

Once something lands on production, `syncEnvironmentBranches` merges it into the environment
branches that `branchSync` in `config/release.json` lists. Each target gets its own
`branch-sync/<target>` branch at the pushed commit, and a merge request from it, so production itself
is never written to.

```ts
import {
  branchSyncFailed,
  createVcsProvider,
  loadReleaseConfig,
  syncEnvironmentBranches,
} from '@simplysf/simply-cicd-core';

const result = await syncEnvironmentBranches({
  vcs: {
    provider: createVcsProvider('gitlab', { token: process.env.PROJECT_ACCESS_TOKEN! }),
    project: 'group/project',
  },
  rules: loadReleaseConfig().config.branchSync,
  sourceBranch: 'environment/production',
  sourceSha: process.env.CI_COMMIT_SHA!,
});
for (const target of result.targets) {
  console.log(target.target, target.status); // 'Merged', 'Up to date', 'Would sync', 'Blocked', or 'Failed'
}
process.exitCode = branchSyncFailed(result) ? 1 : 0;
```

A target that can't merge, because of a conflict, missing approvals, or checks that haven't passed,
keeps its merge request open and reads `Blocked`, with what to do in `detail`. The other targets still
run, and the next run picks the open merge request up again. Sync merges are never squashed, so the
next sync doesn't offer the same changes again.

## Linking commits to ALM issues

The root export is the complete API. A script that only links issues can import the ALM slice instead:

```ts
import { createAlmProvider } from '@simplysf/simply-cicd-core/alm';

const jira = createAlmProvider('jira');
const issues = jira.extractIssues(commitLog, ['PROJ']);
const baseUrl = jira.issueBaseUrl({ host: 'example.atlassian.net' }); // https://example.atlassian.net/browse
const { html } = jira.render(issues, baseUrl);
```

Each provider builds its own link URL from the tracker's host: Jira links to
`https://<host>/browse/<KEY>`, GitLab Issues to `https://<host>/<projectPath>/-/issues/<n>` (host
defaulting to the commits' repository host, then `gitlab.com`). The notify functions take `almHost`
and `almProjectPath` and resolve the URL with `resolveAlmIssueBaseUrl`: `almBaseUrl` (deprecated) >
`almHost` > `.sfdevrc.json`'s `alm.baseUrl` (deprecated) > `alm.host` (`SIMPLY_ALM_HOST`) > the
commits' repository (GitLab Issues only: `CI_SERVER_HOST`/`CI_PROJECT_PATH`, or each happy-soup
package's origin project). See
[design doc 0068](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0068-alm-host-issue-links.md).

Each notify function picks its card from `ciJobStatus`, read through `normalizeCiJobStatus`
(GitLab's `success`/`failed`/`canceled`, and GitHub Actions' `failure`/`cancelled`, in any case):
a success card, a failure card, or a canceled card. A status that is set but not recognized sends
nothing. `happySoupNotifyAfterScript` treats an unset status as success, because GitLab only sets
`CI_JOB_STATUS` in `after_script`. See
[design doc 0070](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0070-notify-canceled-cards.md).

## Telling whose error it is

Most pipeline failures come from what a stage runs, not from the stage: a package that won't install,
a class that won't compile, a failing Apex test. The stage functions log a line before any error that
another tool reported:

```
✖ [SIMPLY-CICD] This is probably not a problem with Simply CI/CD. The error below was reported by Salesforce package installation.
✖ [SIMPLY-CICD] Failed to install packaged dependencies.
```

The error they throw is unchanged. To print the same line where you report it:

```ts
import { describeErrorSource, installPackageDependencies } from '@simplysf/simply-cicd-core';

try {
  await installPackageDependencies({ alias: 'my-org' });
} catch (error) {
  const notice = describeErrorSource(error); // undefined when the source isn't known
  if (notice) console.error(notice);
  throw error;
}
```

Wrap your own calls to other tools in `withErrorSource('Salesforce', () => …)` to have them named the
same way. See
[design doc 0083](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0083-external-error-attribution.md).

## Talking to a VCS platform

The VCS clients are defined in `@simplysf/simply-core` and re-exported here unchanged, with one
shared registry, so either import works.

```ts
import { createVcsProvider } from '@simplysf/simply-cicd-core';

const gitlab = createVcsProvider('gitlab', { token: process.env.GITLAB_TOKEN! });
const mr = await gitlab.findOpenMergeRequest('12345', 'feature/x', 'main'); // project, source, target
```

## Picking the VCS and ALM provider from `.sfdevrc.json`

`loadCicdSfDevRc` reads the shared base fields plus the sections this package owns
(`deploymentPlugins`, `packageOriginOverrides`). The resolvers from `@simplysf/simply-core` apply
the precedence flag > `SIMPLY_*` environment variable > file > default. The old `SIMPLY_CICD_VCS_*` /
`SIMPLY_CICD_ALM_*` names are not read; see the `simply-core` guide for the variable list.

```ts
import { createAlmProvider, createVcsProvider, loadCicdSfDevRc } from '@simplysf/simply-cicd-core';
import { resolveAlmProjectKeys, resolveAlmProviderKind, resolveVcsSettings } from '@simplysf/simply-core';

const { config } = loadCicdSfDevRc();
const { kind, host } = resolveVcsSettings(config, { provider: flags['vcs-provider'] });
const vcs = createVcsProvider(kind, { host, token: process.env.VCS_TOKEN! });
const alm = createAlmProvider(resolveAlmProviderKind(config, flags['alm-provider']));
const projectKeys = resolveAlmProjectKeys(config, flags['alm-project-key']);
```
