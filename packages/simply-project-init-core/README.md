# @simplysf/simply-project-init-core

Creates a new Salesforce DX project from a template on a source-control hosting platform, end to
end: creates the project and waits for the template to land, clones it, applies the template's
customization, records the project in `.sfdevrc.json`, commits and pushes, applies the platform's
post-create configuration, and registers its 2GP unlocked package in the Dev Hub.

The platform is a `ProjectHost`. GitLab ships as `gitlabProjectHost`; another platform, such as
GitHub, is another implementation of the same interface, with no change to `initProject`.

It is the reusable backend for a project-init command. It ships **no template conventions**: which
placeholders a template has, what the project is called, and how progress is shown all come from
the command that calls it. Nothing here prompts, prints, or reads the environment. See
[docs/design/0067](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0067-simply-project-init-core.md).

## Install

```sh
npm install @simplysf/simply-project-init-core
```

## Primary functions

Start here. Each link goes to a worked example in the [simply-project-init-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-project-init-core/).

| You want to…                                                            | Use                                                                                                                                      |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Create a project from a template, from repository to registered package | [`initProject`](https://simplysf.github.io/simply-plugins-core/guides/simply-project-init-core/#creating-a-project-end-to-end)           |
| Host the new project on GitLab                                          | [`gitlabProjectHost`](https://simplysf.github.io/simply-plugins-core/guides/simply-project-init-core/#creating-a-project-end-to-end)     |
| Fill in a template's placeholders in a local folder                     | [`customizeTemplate`](https://simplysf.github.io/simply-plugins-core/guides/simply-project-init-core/#customizing-a-template-on-its-own) |

## Usage

```ts
import { resolveGitLabConfig } from '@simplysf/simply-gitlab-core';
import { gitlabProjectHost, initProject, InitProjectError } from '@simplysf/simply-project-init-core';

try {
  const result = await initProject({
    // Everything GitLab-specific is here: the instance, the token, the baseline.
    host: gitlabProjectHost({ gitlab: resolveGitLabConfig(), baselineConfigPath: './gitlab.json' }),
    project: {
      name: 'MYPF Billing App',
      path: 'billing-app',
      namespace: 'platform/salesforce/apps',
      template: 'platform/templates/sfdx-package',
      visibility: 'internal',
    },
    targetDir: './billing-app',
    // The template's placeholders, derived by your command from its own inputs.
    customization: {
      renames: [{ from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' }],
      replacements: [
        { path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' },
        { path: 'sfdx-project.json', search: 'reference-2gp-app', replace: 'billing-app' },
      ],
      transforms: [{ path: 'README.md', transform: () => '# billing-app\n' }],
    },
    commitMessage: 'chore: set up billing-app from the template',
    membershipGroup: 'platform/salesforce',
    package: {
      devHub: devHubOrg.getConnection(),
      name: 'billing-app',
      path: 'sfdx-source/mypf',
      updateDependencies: 'released',
    },
    onProgress: ({ step, status, detail }) => console.log(step, status, detail ?? ''),
  });
  console.log(`Created ${result.project.webUrl} in ${result.targetDir}`);
} catch (error) {
  if (error instanceof InitProjectError) {
    // The project exists; error.partial says what else was done.
    console.error(error.message, error.step);
  }
  throw error;
}
```

## Adding a platform

A host implements `ProjectHost`:

| Member                                 | Required | What it does                                                                                        |
| -------------------------------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `kind`, `host`                         | yes      | Recorded in `.sfdevrc.json` as `vcs.provider` and `vcs.host` (`host` omitted for the SaaS default). |
| `gitCredential`                        | yes      | `{ username, token }` for git over HTTPS: `oauth2` on GitLab, `x-access-token` on GitHub.           |
| `createFromTemplate(request, onWait?)` | yes      | Creates the project and returns once the template's content is in it, as a `HostedProject`.         |
| `assertMembership(group)`              | no       | Refuses a non-member. Without it, `membershipGroup` is refused before anything is created.          |
| `configure(project)`                   | no       | Post-create configuration. A failure part-way is returned, not thrown.                              |

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking
change; see [`src/index.ts`](src/index.ts).

| Export                                                                              | What it does                                                                                                                                                         |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initProject(options)`                                                              | Runs every step in order on `options.host`. Throws a plain `Error` while nothing exists yet, and an `InitProjectError` carrying what was done once the project does. |
| `InitProjectError`                                                                  | `step` (where it stopped) and `partial` (the result so far). Nothing is deleted automatically: deleting a hosted project cannot be undone.                           |
| `ProjectHost`, `ProjectTemplateRequest`, `HostedProject`, `HostConfigurationResult` | The platform interface, and what goes in and comes out of it.                                                                                                        |
| `gitlabProjectHost(options)`                                                        | GitLab as a `ProjectHost`: template import wait, group membership, `oauth2`/`gitlab-ci-token` git auth, and an optional configuration baseline as `configure`.       |
| `assertGroupMembership`, `createProjectFromTemplate`, `applyProjectBaseline`        | The GitLab steps `gitlabProjectHost` is built from, for a command that composes its own flow.                                                                        |
| `cloneProject(options)` / `commitAndPush(options)`                                  | git over HTTPS with the credential in `GIT_CONFIG_*` environment variables: never in an argument, the remote URL, `.git/config`, or an error message.                |
| `customizeTemplate(dir, rules)`                                                     | Renames, literal replacements, and per-file transforms. Paths outside the project are refused before anything changes; missing files are reported.                   |
| `writeSfDevRcVcs(dir, vcs)`                                                         | Records `vcs` in `.sfdevrc.json`, keeping every other key and the file's formatting, and drops a legacy `gitlabProjectId`.                                           |
| `defaultGitRunner`, `gitAuthEnv(credential)`, `redactToken`                         | The git runner, the credential environment, and the redaction these use.                                                                                             |

The package steps use `updatePackageDependencies` and `registerUnlockedPackage` from
[`@simplysf/simply-package-core`](../simply-package-core).

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
