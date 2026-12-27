# @simplysf/simply-package-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-package-core?label=@simplysf/simply-package-core)](https://npmjs.com/@simplysf/simply-package-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-package-core.svg)](https://npmjs.com/@simplysf/simply-package-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Package/package-version alias resolution, `sfdx-project.json` dependency management, package dependency installation, and Dev Hub version lookup logic. This is not a Salesforce CLI plugin — it's the library layer behind [`@simplysf/simply-package`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-package)'s dependency/version commands, published separately so it can be imported directly by anything that wants the same logic (an editor extension, a CI job, a script) without pulling in the CLI framework.

## Install

```bash
npm install @simplysf/simply-package-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()` — this package ships ESM only.

## Primary functions

Start here. Each link goes to a worked example in the [simply-package-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/).

| You want to…                                                         | Use                                                                                                                                                                     |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install every package a project depends on                           | [`installPackageDependencies`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#installing-a-projects-package-dependencies)                   |
| Install one package version                                          | [`installPackageVersion`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#installing-one-package-version)                                    |
| Move a project's dependencies to newer versions                      | [`updatePackageDependencies`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#updating-dependencies-to-newer-versions)                       |
| Match another project's dependencies                                 | [`syncPackageDependencies`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#matching-another-projects-dependencies)                          |
| Look up which version of a package a project uses                    | [`findPackageVersions`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#finding-where-a-package-is-declared)                                 |
| Clone the source of a project's dependencies                         | [`clonePackageDependencies`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#cloning-the-source-of-a-projects-package-dependencies)          |
| Create an unlocked package in a Dev Hub                              | [`registerUnlockedPackage`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#registering-an-unlocked-package)                                 |
| Take components out of an installed package, keeping them in the org | [`removeInstalledPackageComponents`](https://simplysf.github.io/simply-plugins-core/guides/simply-package-core/#removing-components-from-an-installed-unlocked-package) |

## Examples

```ts
import { Duration } from '@salesforce/kit';
import { installPackageDependencies } from '@simplysf/simply-package-core';

// Installs whatever `sfdx-project.json` declares that isn't already installed (or is newer than
// what is), one package at a time, auto-approving any confirmations. Progress goes to `console`.
const results = await installPackageDependencies({
  project: sfProject,
  targetOrgConnection: connection,
  installType: 'Upgrade',
  wait: Duration.minutes(120),
  progress: { info: console.log, warn: console.warn, stepStart: console.log },
});

const upgraded = results.filter(
  (r) => r.Status === 'Installed' && r.ExistingSubscriberPackageVersionId !== r.SubscriberPackageVersionId,
);
```

```ts
import { registerUnlockedPackage, updatePackageDependencies } from '@simplysf/simply-package-core';

// Moves every dependency the Dev Hub owns to its latest released version, then registers the
// project's package. Both write sfdx-project.json.
await updatePackageDependencies({ connection: devHubConnection, project: sfProject, mode: 'released' });
const { packageId } = await registerUnlockedPackage({
  connection: devHubConnection,
  project: sfProject,
  name: 'billing-app',
  path: 'sfdx-source/mypf',
});
```

```ts
import { clonePackageDependencies } from '@simplysf/simply-package-core';

// Clones each mapped dependency into a sibling folder (../<repo>), following dependencies of
// dependencies too. Dependencies with no mapping come back as `No repository` rows.
const rows = await clonePackageDependencies({ projectDir: process.cwd(), recursive: true, depth: 1 });
const failed = rows.filter((row) => row.status === 'Failed');
```

```ts
import { syncPackageDependencies } from '@simplysf/simply-package-core';

// Gives this project the versions another project uses, for the packages both depend on. The source
// can be a local folder or any git URL. `addMissing` and `removeExtra` make it a full match.
const { rows } = await syncPackageDependencies({
  projectDir: process.cwd(),
  source: 'https://github.com/acme/release-project.git',
  sourceRef: 'v2.4.0',
});
const updated = rows.filter((row) => row.status === 'Updated');
```

```ts
import { removeInstalledPackageComponents } from '@simplysf/simply-package-core';

// Takes two components out of an installed unlocked package; both stay in the org. Salesforce has
// no API for this, so it goes through Setup with the connection's access token, which needs the
// `web` or `full` OAuth scope (as `sf org login web` grants).
const { results } = await removeInstalledPackageComponents({
  connection: subscriberOrgConnection,
  package: 'billing-app',
  components: ['ApexClass:InvoiceService', 'CustomField:Invoice__c.Region__c'],
  // dryRun: true, // resolve and report, remove nothing
  onRemoveSent: (sent, total) => console.log(`${sent}/${total} Remove requests done`),
});
const failed = results.filter((result) => result.status === 'failed');
```

```ts
import { readSfdxProject } from '@simplysf/simply-core';
import { findPackageVersions } from '@simplysf/simply-package-core';

const matches = findPackageVersions(await readSfdxProject(), 'MyPackage');
```

```ts
import { buildVersionService } from '@simplysf/simply-package-core';

const versionService = await buildVersionService(connection, sfProject);
const alias = versionService.getVersionAlias('04t000000000001AAA');
```

```ts
import { buildProjectService } from '@simplysf/simply-package-core';

const projectService = await buildProjectService(sfProject);
const dependenciesByDirectory = projectService.getDependenciesByDirectory();
```

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

| Export                                                                                                                                                                                                                                                                                                          | Description                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `splitPackageAlias(value)`                                                                                                                                                                                                                                                                                      | Splits a package reference into its name and version parts, on the last `@`.                                                                                                                                                                                                                                                                                                          |
| `findPackageVersions(project, packageName, options?)`                                                                                                                                                                                                                                                           | Finds every place a package name is declared in an `sfdx-project.json`, and the version declared there.                                                                                                                                                                                                                                                                               |
| `buildVersionService(connection, project, filterIds?)`                                                                                                                                                                                                                                                          | Loads Dev Hub packages/versions and returns a queryable alias-resolution/version-choice service.                                                                                                                                                                                                                                                                                      |
| `buildProjectService(project)`                                                                                                                                                                                                                                                                                  | Reads/writes an `sfdx-project.json`'s package dependencies and related plugin config.                                                                                                                                                                                                                                                                                                 |
| `installPackageDependencies(options)`                                                                                                                                                                                                                                                                           | Installs a project's declared package dependencies into an org, and reports each one's outcome. `hooks` runs work before the first install and after each package.                                                                                                                                                                                                                    |
| `updatePackageDependencies(options)`                                                                                                                                                                                                                                                                            | Updates a project's package dependencies against the Dev Hub — to the latest released version, a `LATEST` build, or a caller-chosen version — and writes `sfdx-project.json`. Reports each dependency's outcome as it goes.                                                                                                                                                           |
| `registerUnlockedPackage(options)`                                                                                                                                                                                                                                                                              | Creates a 2GP unlocked package in the Dev Hub for one package directory, and records it in `sfdx-project.json` without reformatting the rest of the file.                                                                                                                                                                                                                             |
| `UpdatePackageDependenciesOptions`, `DependencyUpdateMode`, `DependencyUpdateEvent`, `DependencyUpdateStage`, `DependencyVersionRequest`, `RegisterUnlockedPackageOptions`, `RegisterUnlockedPackageResult`                                                                                                     | Option, callback, and result types for the two above.                                                                                                                                                                                                                                                                                                                                 |
| `installPackageVersion(options)`                                                                                                                                                                                                                                                                                | Installs one package version into an org non-interactively, as `sf package install --no-prompt` does; a still-running install after `wait` is reported as `IN_PROGRESS`, an `ERROR` throws `PackageInstallError`.                                                                                                                                                                     |
| `syncPackageDependencies(options)`                                                                                                                                                                                                                                                                              | Brings a project's dependencies in line with another project's `sfdx-project.json`, from a local folder or a git URL. Needs no org.                                                                                                                                                                                                                                                   |
| `SyncPackageDependenciesOptions`, `DependencySyncResult`, `DependencySyncRow`, `DependencySyncStatus`                                                                                                                                                                                                           | Option and result types for `syncPackageDependencies`.                                                                                                                                                                                                                                                                                                                                |
| `clonePackageDependencies(options)`                                                                                                                                                                                                                                                                             | Git-clones the source repositories of a project's dependencies, as given by each package's `repository` in `plugins.simply.packages`, into folders next to the project.                                                                                                                                                                                                               |
| `resolveDependencyRepository(packageRef, repositories, packageAliases?)`                                                                                                                                                                                                                                        | Finds a dependency's repository entry: exact key, then alias prefix before `@`, then by resolved ID.                                                                                                                                                                                                                                                                                  |
| `readDependencyRepositories(project, source?)`                                                                                                                                                                                                                                                                  | Reads and validates a project's `plugins.simply.packages` map and returns each entry's `repository`, rejecting URLs that contain credentials.                                                                                                                                                                                                                                         |
| `isIgnoredDependency(packageRef, ignore, packageAliases?)` / `hasCredentialsInUrl(url)` / `normalizeRepositoryUrl(url, baseDir)`                                                                                                                                                                                | Helpers behind `clonePackageDependencies`: the ignore-list check, the credential check, and the URL form used to deduplicate repositories.                                                                                                                                                                                                                                            |
| `defaultGitRunner`                                                                                                                                                                                                                                                                                              | The `GitRunner` `clonePackageDependencies` uses unless given another: `git` on `PATH`, without a shell, with prompts, submodules, and the `ext::` transport disabled.                                                                                                                                                                                                                 |
| `PackagesConfigSchema` / `PackageConfigSchema` / `DependencyRepositorySchema` / `PACKAGES_CONFIG_PATH`                                                                                                                                                                                                          | Zod schemas for the `plugins.simply.packages` map, one entry in it, and an entry's `repository`, and the map's config path.                                                                                                                                                                                                                                                           |
| `ClonePackageDependenciesOptions`, `ClonePackageDependenciesProgress`, `DependencyCloneResult`, `DependencyCloneStatus`, `GitRunner`, `DependencyRepository`, `DependencyRepositories`, `PackageConfig`, `PackagesConfig`, `ResolvedDependencyRepository`                                                       | Option, progress, result, and config types for `clonePackageDependencies`.                                                                                                                                                                                                                                                                                                            |
| `listInstalledPackageComponents(options)`                                                                                                                                                                                                                                                                       | Lists a package installed in an org, and its components as Setup's _View Components_ page shows them (labels, not API names). Accepts the package's name, `0A3` installed-package id, or `033` subscriber package id.                                                                                                                                                                 |
| `removeInstalledPackageComponents(options)`                                                                                                                                                                                                                                                                     | Removes components from an installed no-namespace unlocked package without deleting them from the org, by replaying the page's _Remove_ link. Takes `Type:FullName` selectors (as in `package.xml`) or record ids, resolves all of them before removing anything, and verifies each removal. A component that isn't in the package reports `not-in-package`, so a re-run is harmless. |
| `resolveInstalledPackage(connection, value)` / `parseInstalledPackageComponentsPage(html)` / `installedPackageComponentsPath(id)`                                                                                                                                                                               | The pieces behind those two: package resolution (refuses a namespaced package), the page parser, and the page's path.                                                                                                                                                                                                                                                                 |
| `InstalledPackageComponent`, `InstalledPackageInfo`, `InstalledPackageComponentsOptions`, `ListInstalledPackageComponentsResult`, `RemoveInstalledPackageComponentsOptions`, `RemoveInstalledPackageComponentsResult`, `RemoveComponentResult`, `RemoveComponentStatus`, `SetupPageClient`                      | Their option and result types.                                                                                                                                                                                                                                                                                                                                                        |
| `parseDependency(resolvedPackage, versionNumber?)`                                                                                                                                                                                                                                                              | Parses a resolved dependency reference into its component parts.                                                                                                                                                                                                                                                                                                                      |
| `reducePackageInstallRequestErrors(request)`                                                                                                                                                                                                                                                                    | Formats a failed `PackageInstallRequest`'s errors as a numbered-list string.                                                                                                                                                                                                                                                                                                          |
| `isDependenciesPackagingDirectory(packageDir)`                                                                                                                                                                                                                                                                  | Type guard narrowing a package directory to one that declares a `dependencies` array.                                                                                                                                                                                                                                                                                                 |
| `isPackage2Id` / `isPackage2VersionId` / `isSubscriberPackageId` / `isSubscriberPackageVersionId`                                                                                                                                                                                                               | Predicates for the four package-ID prefixes (`0Ho`, `05i`, `033`, `04t`).                                                                                                                                                                                                                                                                                                             |
| `PACKAGE_PREFIX_PACKAGE2` / `PACKAGE_PREFIX_PACKAGE2_VERSION` / `PACKAGE_PREFIX_SUBSCRIBER_PACKAGE` / `PACKAGE_PREFIX_SUBSCRIBER_PACKAGE_VERSION`                                                                                                                                                               | The four package-ID prefix constants.                                                                                                                                                                                                                                                                                                                                                 |
| `BasePackageDirWithDependenciesSchema`                                                                                                                                                                                                                                                                          | Zod schema for a package directory entry that declares a `dependencies` array.                                                                                                                                                                                                                                                                                                        |
| `InstallPackageDependenciesOptions`, `InstallPackageDependenciesProgress`, `InstallPackageDependenciesPrompts`, `InstallPackageDependenciesHooks`, `PackageToInstall`, `PackageInstallStatus`, `PackageInstallType`, `PackageInstallSecurityType`, `PackageInstallUpgradeType`, `PackageInstallApexCompileType` | Option, progress/prompt callback, per-package result, and enum types for `installPackageDependencies`.                                                                                                                                                                                                                                                                                |
| `InstallPackageVersionOptions`, `InstallPackageVersionResult`                                                                                                                                                                                                                                                   | Option and result types for `installPackageVersion`.                                                                                                                                                                                                                                                                                                                                  |
| `PackageVersionSource`, `PackageVersionMatch`, `FindPackageVersionsOptions`                                                                                                                                                                                                                                     | Result and option types for `findPackageVersions`.                                                                                                                                                                                                                                                                                                                                    |
| `PackageVersionService`, `VersionChoice`, `VersionServiceFilterIds`                                                                                                                                                                                                                                             | The service `buildVersionService` returns, the choice rows it builds, and its optional ID filter.                                                                                                                                                                                                                                                                                     |
| `SfdxProjectService`, `DependencyChange`, `PackageDependenciesManageResult`                                                                                                                                                                                                                                     | The service `buildProjectService` returns, and the change/result shapes its `applyChanges` consumes.                                                                                                                                                                                                                                                                                  |
| `ParsedDependency`, `PackageDirDependency`, `BasePackageDirWithDependencies`                                                                                                                                                                                                                                    | A parsed dependency reference, a raw `dependencies` entry, and a package directory that declares them.                                                                                                                                                                                                                                                                                |

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
