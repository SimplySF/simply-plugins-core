# @simplysf/simply-cicd-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-cicd-core?label=@simplysf/simply-cicd-core)](https://npmjs.com/@simplysf/simply-cicd-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-cicd-core.svg)](https://npmjs.com/@simplysf/simply-cicd-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Salesforce CI/CD pipeline stages (build, deploy, notify, sfdx-dependabot), ALM issue linking (Jira, GitLab Issues) and VCS API clients (GitHub, GitLab). This is not a Salesforce CLI plugin — it's the library layer behind [`@simplysf/simply-cicd`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-cicd), published separately so it can be imported directly by anything that wants the same logic (a bot, a script, a CI job) without pulling in the CLI framework.

`@simplysf/simply-cicd` is a thin command layer over this package: its commands parse flags and call the functions below. Only its oclif flag declarations stay in the plugin. See [docs/design/0037-simply-cicd-core.md](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0037-simply-cicd-core.md) for the original `alm/`/`vcs/` split and [docs/design/0053-simply-cicd-core-common.md](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0053-simply-cicd-core-common.md) for the move of everything else.

## Install

```bash
npm install @simplysf/simply-cicd-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()` — this package ships ESM only. `vcs/`'s GitHub/GitLab clients use the platform `fetch`. Salesforce operations run in-process through `@salesforce/core`, `@salesforce/packaging`, `@salesforce/apex-node` and `@salesforce/source-deploy-retrieve` / `@salesforce/source-tracking`. `sf` is only needed on `PATH` for `installPlugin`/`installDeploymentPlugins` (which manage the CLI's own plugins) and for any deploy-stage scripts of yours that call it; `git` (via `execa`) is needed by the stages that tag, clone or diff. Stages write `[SIMPLY-CICD]`-prefixed progress output to the console.

## Primary functions

Start here. Each link goes to a worked example in the [simply-cicd-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/).

| You want to…                                               | Use                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a scratch org for a build                           | [`createScratchOrg`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org)                                                                                                                                                                                                                                                                              |
| Prepare that scratch org and run its Apex tests            | [`installDependencies`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org), [`pushToScratch`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org), [`runScratchApexTests`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org) |
| Create a package version and tag it                        | [`createPackageVersion`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#creating-a-package-version)                                                                                                                                                                                                                                                                                     |
| Run a deploy stage for a single-package project            | [`deployProject`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#deploying)                                                                                                                                                                                                                                                                                                             |
| Run a deploy stage for a multi-package (happy-soup) org    | [`deployHappySoup`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#deploying)                                                                                                                                                                                                                                                                                                           |
| Post a build result to Microsoft Teams                     | [`sendBuildNotification`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#sending-a-build-notification)                                                                                                                                                                                                                                                                                  |
| Open a happy-soup release                                  | [`createReleaseBranch`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#opening-a-happy-soup-release)                                                                                                                                                                                                                                                                                    |
| Merge a happy-soup release after production                | [`mergeReleaseMergeRequest`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#merging-a-happy-soup-release-after-production)                                                                                                                                                                                                                                                              |
| Bring environment branches up to date with production      | [`syncEnvironmentBranches`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#syncing-environment-branches-after-production)                                                                                                                                                                                                                                                               |
| Find and link the Jira or GitLab issues in commit messages | [`createAlmProvider`](https://simplysf.github.io/simply-plugins-core/guides/simply-cicd-core/#linking-commits-to-alm-issues)                                                                                                                                                                                                                                                                                     |

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

### ALM and VCS

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

The same names are also available on subpaths, so a caller can import one slice: `@simplysf/simply-cicd-core/alm`, `/vcs`, `/build`, `/deploy`, `/notify`, `/happySoup`, `/sfdxDependabot`, `/schemas`, and `/kernel`. The root stays the complete index. `logger`, `runSf`, and the git helpers live on `/kernel` and on the root. See [docs/design/0080](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0080-cicd-core-subpath-exports.md).

| Export                             | Description                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `createAlmProvider(kind)`          | Builds an `AlmProvider` for a registered ALM tool (`'jira'`, `'gitlab-issues'`).                             |
| `listAlmProviderKinds()`           | The ALM tools currently registered, for flag options and error messages.                                     |
| `registerAlmProvider(...)`         | Registers a custom `AlmProvider` implementation without modifying this package.                              |
| `JiraProvider`                     | Extracts `PROJECT-123`-style issue keys from commit-log text and renders them as plain-text/HTML links.      |
| `GitLabIssuesProvider`             | Extracts GitLab's bare `#123` issue references from commit-log text; project keys are not used.              |
| `toAlmOrigin(host)`                | Normalizes a tracker host (`jira.example.com`) to an origin (`https://jira.example.com`) for building URLs.  |
| `createVcsProvider(kind, options)` | Builds a `VcsProvider` for a registered platform (`'github'`, `'gitlab'`), given host/token options.         |
| `listVcsProviderKinds()`           | The VCS platforms currently registered.                                                                      |
| `registerVcsProvider(...)`         | Registers a custom `VcsProvider` implementation without modifying this package.                              |
| `GitHubProvider`                   | A `VcsProvider` backed by the GitHub REST API — branches, merge requests (pull requests), CI variables, etc. |
| `GitLabProvider`                   | A `VcsProvider` backed by the GitLab REST API v4 — same surface as `GitHubProvider`.                         |

The VCS exports are defined in `@simplysf/simply-core` and re-exported here unchanged, sharing one
provider registry, so importing them from either package is equivalent. See that package's README for
the optional `findRelease`, `createRelease`, and `setDefaultBranch` members, and the optional merging
members (`getMergeRequest`, `findMergeRequests`, `getMergeability`, `markMergeRequestReady`,
`mergeMergeRequest`).

Types (`AlmProviderKind`, `AlmIssueRef`, `AlmIssueRendering`, `AlmIssueTarget`, `AlmRepositoryRef`,
`AlmProvider`, `AlmProviderFactory`, `AlmLinkSettings`,
`VcsProviderKind`, `VcsProject`, `VcsProjectRef`, `VcsBranch`, `VcsCommit`, `VcsCommitLogEntry`,
`VcsMergeRequest`, `VcsProjectVariable`, `VcsRelease`, `VcsReleaseInput`, `VcsTerminology`,
`VcsCiContext`, `VcsProviderOptions`, `VcsProvider`, `VcsProviderFactory`) are also exported from the
package root.

```ts
import { createAlmProvider } from '@simplysf/simply-cicd-core';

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

```ts
import { createVcsProvider } from '@simplysf/simply-cicd-core';

const gitlab = createVcsProvider('gitlab', { token: process.env.GITLAB_TOKEN! });
const mr = await gitlab.findOpenMergeRequest('12345', 'feature/x', 'main'); // project, source, target
```

`VcsProviderKind` and `AlmProviderKind` are defined in `@simplysf/simply-core` (so `.sfdevrc.json`
can be validated without this package) and re-exported here unchanged.

### `.sfdevrc.json`

| Export                                    | Description                                                                                                                                                              |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loadCicdSfDevRc(cwd?, env?)`             | Loads and validates `.sfdevrc.json` with the base fields plus `deploymentPlugins` and `packageOriginOverrides`, overlaying the `SIMPLY_*` env vars. Throws if malformed. |
| `cicdSfDevRcSchema`                       | That schema, for consumers that want to extend it further.                                                                                                               |
| `getPackageOriginOverride(name, config?)` | The `packageOriginOverrides` entry for a package, if any.                                                                                                                |
| `getAlmProjectKeys(passedKey?)`           | **Deprecated.** Use `resolveAlmProjectKeys(loadCicdSfDevRc().config, passedKey)` from `@simplysf/simply-core`. The passed key now wins over the file.                    |
| `CicdSfDevRc`, `PackageOriginOverride`    | Types.                                                                                                                                                                   |

```ts
import { createVcsProvider, loadCicdSfDevRc } from '@simplysf/simply-cicd-core';
import { resolveVcsSettings } from '@simplysf/simply-core';

const { config } = loadCicdSfDevRc();
const { kind, host } = resolveVcsSettings(config, { provider: flags['vcs-provider'], host: flags['vcs-host'] });
const vcs = createVcsProvider(kind, { host, token: process.env.VCS_TOKEN! });
```

### Pipeline stages

The modules `@simplysf/simply-cicd`'s commands run, also exported from the package root. Each stage function takes a plain options object (the camelCase equivalent of the command's flags) and throws on failure. Full signatures are in the [API reference](https://simplysf.github.io/simply-plugins-core/api/simply-cicd-core/readme/).

| Area                                  | Main exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build                                 | `createScratchOrg`, `deleteScratchOrg`, `cleanupScratchOrgs`, `pushToScratch`, `runScratchApexTests`, `installDependencies`, `createPackageVersion`, `createFallbackTag`, `determinePackageChanges`, `runLwcJest`, `runCheckPermissionSets`, `runFlowDelta`, `runFlexipageDelta`, `publishUtamPageObjects`, `publishAerPackage`, `VersionTagFormat`                                                                                                                                                                                                  |
| Deploy                                | `deployProject`, `deployHappySoup`, `runDeployStage`, `validateDeployFiles`, `toProjectStageOptions`, `toHappySoupStageOptions`, plus the `deployCommon` helpers (`runDeploymentSteps`, `loadProgress`, `updateProgress`, `installDeployPackageDependencies`, `runDeployApexTests`, `loadAndValidateDeployConfig`, …)                                                                                                                                                                                                                                |
| Notify                                | `sendBuildNotification`, `projectNotifyBeforeScript`/`projectNotifyAfterScript`, `happySoupNotifyBeforeScript`/`happySoupNotifyAfterScript`, `normalizeCiJobStatus`, `getCommitStories`, `getTagAtHead`, `getRemoteCommitStories`, `resolveAlmIssueBaseUrl`, `ciRepository`, `sendNotification`, `renderNotifyTemplate`, `NOTIFY_TEMPLATES`                                                                                                                                                                                                          |
| sfdx-dependabot                       | `discoverEligibleProjects`, `processProject`, `applyProjectUpdate`, `updateSfdxProject`                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Schemas (zod)                         | `deployConfigSchema`, `deployProgressSchema`, `deployRulesSchema`, `deployStageSchema`                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Salesforce org and package operations | `authenticateOrg` (JWT or SFDX auth URL), `requestPackageVersionCreate`, `getPackageVersionCreateStatus`, `deployProjectSource`, `getPackageVersionReport`, `listInstalledPackages`, `getOrgConnection`, `getOrgInstanceUrl`, `getScratchOrgCapacity` (daily and active scratch org limits), `getRemainingDailyScratchOrgs` (deprecated), `assignPermissionSets`, `assignPermissionSetLicenses` (`AssignmentError`), `createScratchOrgOnHub`, `deleteTargetScratchOrg` (in-process via `@salesforce/core` / `@salesforce/packaging`, no `sf` needed) |
| Error attribution                     | `getErrorSource`, `describeErrorSource`, `logErrorSource`, `setErrorSource`, `withErrorSource`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `sf`/`git`/env utilities              | `runSf`, `runSfJson`, `installPackageDependencies`, `normalizePackageRetryAttempts`, `runApexTests`, `installPlugin`, `cloneRepo`, `appendToEnvFile`, `resolveString`/`resolveBoolean`, `logger`                                                                                                                                                                                                                                                                                                                                                     |

An error that another tool reported (a Salesforce API, `git`, `npm`, Jest, the GitLab or GitHub API, a project's own deploy script) is logged after a line that says so: `This is probably not a problem with Simply CI/CD. The error below was reported by Salesforce package installation.` The thrown error itself is unchanged; call `describeErrorSource(error)` to get the same line where you report it. See [design doc 0083](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0083-external-error-attribution.md).

```ts
import { deployProject } from '@simplysf/simply-cicd-core';

// The same work `sf simply cicd deploy project install-packaged` does, without the CLI.
await deployProject({
  stage: 'install-packaged',
  alias: 'uat',
  ciJobToken: process.env.CI_JOB_TOKEN!,
  vcsProvider: 'gitlab',
  deployConfigFile: 'config/deploy.json',
});
```

Deployment stages run scripts from each repository's `bin/` folder: `preDestructive.sh`, `preInstall.sh`, `unpackagedDeploy.sh`, `postDeploy.sh` and `postDestructive.sh`, one per stage. `postInstall.sh` runs inside `install-packaged` instead, right after its package and before the next one, for deployments that set `"postInstall": true`. It runs on every deployment, also when the package was already installed, so it must be safe to repeat. See [design doc 0086](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0086-pre-install-and-post-install.md).

### Happy-soup release branches

The developer-run side of a happy-soup release, behind `sf simply cicd happy-soup release create` and
`release stage`. Neither prints anything: each returns a structured result, with any warnings in it.

```ts
import { createReleaseBranch, resolveHappySoupVcs, stageReleaseBranch } from '@simplysf/simply-cicd-core';

// Cut release/2026-10-19 from the remote's production branch, commit the deployment steps and
// config templates, push, and open a draft merge request back into production.
await createReleaseBranch({
  date: '2026-10-19',
  vcs: resolveHappySoupVcs({ token: process.env.SIMPLY_VCS_TOKEN }),
});

// Start platform/core/PROJ-1058 from the remote's copy of the release branch, and check it out.
await stageReleaseBranch({ team: 'platform', app: 'core', name: 'PROJ-1058', baseBranch: 'release/2026-10-19' });
```

Settings come from `config/release.json` (`loadReleaseConfig`): `teams` and `applications` for
prompts, `productionBranch` (default `environment/production`), the two template paths, and
`branchSync` (below). The deployment config lands where `determineDeployConfigFile` looks for the
branch, so the deploy stages find it. Both functions refuse a dirty working tree before changing
anything, never force a checkout, and check out a branch that's already on the remote instead of
recreating it.

### Merging the release after the production close-out

`mergeReleaseMergeRequest` is behind the `merge-release` happy-soup deploy stage
(`deployHappySoup({ stage: 'merge-release', ... })`). Run it after the production
`deployment-close-out` job.

It finds the release branch's merge request into production. It then checks that the merge request
holds only the deployed commit plus close-out's own commits (`CLOSE_OUT_COMMIT_MESSAGES`), marks it
ready if it's a draft, and waits for the platform to say it can merge. Finally it merges, passing the
checked head SHA. A merge request that has already merged reports `Already merged`, so retrying is
safe.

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
console.log(result.status, result.mergeCommitSha);
```

The close-out commit is `[skip ci]`, so the merge request's head never runs a pipeline. On GitLab,
"Pipelines must succeed" then also needs "Skipped pipelines are considered successful". On GitHub,
required status checks on the production branch block the merge the same way.

### Syncing environment branches after a merge into production

`syncEnvironmentBranches` merges a pushed branch into the environment branches that
`branchSync` in `config/release.json` names (see
[design doc 0072](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0072-happy-soup-branch-sync.md)).
Run it on every push to the source branch.

```json
{
  "branchSync": [{ "source": "environment/production", "targets": ["environment/ldvtest", "environment/uat"] }]
}
```

`source` defaults to `productionBranch`. A target can't be its own source or follow two sources,
and the rules can't form a cycle; `parseReleaseConfig` names the rule that breaks one of these.

For each target, the operation creates `branch-sync/<target>` at the pushed commit, opens a merge
request from it into the target, waits for the platform, and merges without squashing. The source
branch is never written to. A target that can't merge keeps its merge request open and is reported
`Blocked` with the reason and what to do; the next run picks that merge request up again rather than
opening another. Each target ends `Merged`, `Up to date`, `Would sync` (on a dry run), `Blocked`,
or `Failed`, and `branchSyncFailed(result)` says whether any is stuck.

```ts
import { createVcsProvider, loadReleaseConfig, syncEnvironmentBranches } from '@simplysf/simply-cicd-core';

const result = await syncEnvironmentBranches({
  vcs: {
    provider: createVcsProvider('gitlab', { token: process.env.PROJECT_ACCESS_TOKEN! }),
    project: 'group/project',
  },
  rules: loadReleaseConfig().config.branchSync,
  sourceBranch: process.env.CI_COMMIT_REF_NAME!,
  sourceSha: process.env.CI_COMMIT_SHA!,
});
for (const target of result.targets) console.log(target.target, target.status, target.detail ?? '');
```

### Environment variables and dotenv keys

Every variable this package defines starts with `SIMPLY_CICD_`. The unprefixed names in the right
column are **deprecated and will be removed in a future release**. Until then, every writer also
writes the old name with the same value, and every reader falls back to it, logging a deprecation
warning when it does. Move pipeline YAML (`rules:`, `$VAR` references) to the new names now.

| Variable                                             | Deprecated name                          | Written by / read by                                                                     |
| ---------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `SIMPLY_CICD_PACKAGE_CHANGED`                        | `PACKAGE_CHANGED`                        | `determinePackageChanges`; read by `getSkipReason`                                       |
| `SIMPLY_CICD_LAST_TAG`                               | `LAST_TAG`                               | `determinePackageChanges`                                                                |
| `SIMPLY_CICD_BUILT_SUBSCRIBER_PACKAGE_VERSION_ID`    | `SUBSCRIBER_PACKAGE_VERSION_ID`          | `createPackageVersion`, `createFallbackTag`; read by `resolveSubscriberPackageVersionId` |
| `SIMPLY_CICD_AER_PACKAGE_URL` / `_FILE` / `_VERSION` | `AER_PACKAGE_URL` / `_FILE` / `_VERSION` | `publishAerPackage`                                                                      |
| `SIMPLY_CICD_UTAM_PAGE_OBJECTS_PACKAGE` / `_VERSION` | `UTAM_PAGE_OBJECTS_PACKAGE` / `_VERSION` | `publishUtamPageObjects`                                                                 |
| `SIMPLY_CICD_CREATED_BY_JOB_NAME`                    | `CREATED_BY_JOB_NAME`                    | `projectNotifyBeforeScript`                                                              |
| `SIMPLY_CICD_PREV_INSTALLED_PACKAGE_VERSION`         | `PREV_INSTALLED_PACKAGE_VERSION`         | `projectNotifyBeforeScript`                                                              |
| `SIMPLY_CICD_TARGET_PACKAGE_VERSION`                 | `TARGET_PACKAGE_VERSION`                 | `projectNotifyBeforeScript`                                                              |
| `SIMPLY_CICD_SFDX_DEPENDABOT_ENABLED`                | `SFDX_DEPENDABOT_ENABLED`                | Repository-level CI variable read by `processProject` to opt a project in                |

`CICD_ENV_VARS` and `LEGACY_CICD_ENV_VARS` export these names. `readCicdEnvVar`, `findCicdVar` and
`withLegacyCicdEnvVars` are the read/write helpers that handle the fallback. The existing
`*_KEY` constants (`SUBSCRIBER_PACKAGE_VERSION_ID_KEY`, `AER_PACKAGE_URL_KEY`, `UTAM_PACKAGE_KEY`, …)
now hold the `SIMPLY_CICD_` names.

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
