# @simplysf/simply-project-init-core

Creates a new Salesforce DX project from a GitLab template, end to end: creates the GitLab project
and waits for the template import, clones it, applies the template's customization, records the
project in `.sfdevrc.json`, commits and pushes, holds it to a configuration baseline, and registers
its 2GP unlocked package in the Dev Hub.

It is the reusable backend for a project-init command. It ships **no template conventions**: which
placeholders a template has, what the project is called, and how progress is shown all come from
the command that calls it. Nothing here prompts, prints, or reads the environment. See
[docs/design/0067](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0067-simply-project-init-core.md).

## Install

```sh
npm install @simplysf/simply-project-init-core
```

## Usage

```ts
import { resolveGitLabConfig } from '@simplysf/simply-gitlab-core';
import { initProject, InitProjectError } from '@simplysf/simply-project-init-core';

try {
  const result = await initProject({
    gitlab: resolveGitLabConfig(),
    project: {
      name: 'MYPF Billing App',
      path: 'billing-app',
      namespace: 'platform/salesforce/apps',
      templateProject: 'platform/templates/sfdx-package',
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
      transforms: [{ path: 'README.md', transform: (text) => `# billing-app\n` }],
    },
    commitMessage: 'chore: set up billing-app from the template',
    membershipGroup: 'platform/salesforce',
    baselineConfigPath: './gitlab.json',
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
    // The GitLab project exists; error.partial says what else was done.
    console.error(error.message, error.step);
  }
  throw error;
}
```

## API

Everything below is exported from the package root. Removing or renaming an export is a breaking
change; see [`src/index.ts`](src/index.ts).

| Export                                                      | What it does                                                                                                                                             |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initProject(options)`                                      | Runs every step below in order. Throws a plain `Error` while nothing exists yet, and an `InitProjectError` carrying what was done once the project does. |
| `InitProjectError`                                          | `step` (where it stopped) and `partial` (the result so far). Nothing is deleted automatically: deleting a GitLab project cannot be undone.               |
| `assertGroupMembership(client, group)`                      | Refuses unless the token's user is an active member of the group (inherited membership counts).                                                          |
| `createProjectFromTemplate(client, refs, options?)`         | Creates the project from a template and waits for GitLab to finish importing it. A failed or timed-out import names the project, which exists by then.   |
| `cloneProject(options)` / `commitAndPush(options)`          | git over HTTPS with the token in `GIT_CONFIG_*` environment variables: never in an argument, the remote URL, `.git/config`, or an error message.         |
| `customizeTemplate(dir, rules)`                             | Renames, literal replacements, and per-file transforms. Paths outside the project are refused before anything changes; missing files are reported.       |
| `writeSfDevRcVcs(dir, vcs)`                                 | Records `vcs` in `.sfdevrc.json`, keeping every other key and the file's formatting, and drops a legacy `gitlabProjectId`.                               |
| `applyProjectBaseline(client, project, configPath)`         | Holds the project to a simply-gitlab configuration baseline. A failure part-way is returned, not thrown.                                                 |
| `defaultGitRunner`, `gitAuthEnv(credential)`, `redactToken` | The git runner, the credential environment, and the redaction these use.                                                                                 |

The package steps use `updatePackageDependencies` and `registerUnlockedPackage` from
[`@simplysf/simply-package-core`](../simply-package-core).

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
