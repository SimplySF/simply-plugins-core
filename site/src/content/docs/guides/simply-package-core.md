---
title: simply-package-core
description: The primary functions of @simplysf/simply-package-core, with worked examples.
---

Package/package-version alias resolution, `sfdx-project.json` dependency management, package
dependency installation, and Dev Hub version lookup logic. Full signatures and types are in the
[API reference](/api/simply-package-core/readme/).

```sh
npm install @simplysf/simply-package-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection`/
`SfProject` — see [Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                         | Use                                                                                           |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Install every package a project depends on                           | [`installPackageDependencies`](#installing-a-projects-package-dependencies)                   |
| Install one package version                                          | [`installPackageVersion`](#installing-one-package-version)                                    |
| Move a project's dependencies to newer versions                      | [`updatePackageDependencies`](#updating-dependencies-to-newer-versions)                       |
| Match another project's dependencies                                 | [`syncPackageDependencies`](#matching-another-projects-dependencies)                          |
| Look up which version of a package a project uses                    | [`findPackageVersions`](#finding-where-a-package-is-declared)                                 |
| Clone the source of a project's dependencies                         | [`clonePackageDependencies`](#cloning-the-source-of-a-projects-package-dependencies)          |
| Create an unlocked package in a Dev Hub                              | [`registerUnlockedPackage`](#registering-an-unlocked-package)                                 |
| Take components out of an installed package, keeping them in the org | [`removeInstalledPackageComponents`](#removing-components-from-an-installed-unlocked-package) |

## Installing a project's package dependencies

The engine behind `sf simply package dependencies install`, without the CLI. Dependencies are
resolved from `sfdx-project.json` (aliases, or a Dev Hub for `package` + `versionNumber` pairs),
compared against what the org already has, and installed one at a time.

```ts
import { Duration } from '@salesforce/kit';
import { installPackageDependencies } from '@simplysf/simply-package-core';

const results = await installPackageDependencies({
  project: sfProject,
  targetOrgConnection: connection,
  // Only invoked if a dependency is declared as package + versionNumber.
  targetDevHubConnection: async () => devHubOrg.getConnection(),
  installType: 'Upgrade', // or 'All' | 'Delta'
  installationKeys: { MyProtectedPackage: 'key' }, // alias or 04t id → key
  wait: Duration.minutes(120),
  retryAttempts: 2,
  progress: { info: console.log, warn: console.warn, stepStart: console.log },
  // Omit `prompts` to auto-approve the Delete-upgrade and external-sites confirmations.
});

for (const result of results) {
  console.log(`${result.PackageName}: ${result.Status}`);
}
```

To do something between installs, pass `hooks`. `beforeInstalls` gets every package once they've been compared
with the org, before the first install. `afterPackage` runs after each package, installed or skipped, and the next
package waits for it. A hook that throws stops the run with its own error, and is never retried:

```ts
await installPackageDependencies({
  project: sfProject,
  targetOrgConnection: connection,
  hooks: {
    afterPackage: async ({ PackageName, Status }) => {
      if (Status === 'Installed') await configurePackage(PackageName);
    },
  },
});
```

## Installing one package version

```ts
import { Duration } from '@salesforce/kit';
import { installPackageVersion } from '@simplysf/simply-package-core';

const { status } = await installPackageVersion({
  targetOrgConnection: connection,
  aliasOrId: '04t000000000001AAA',
  wait: Duration.minutes(30),
});
// 'SUCCESS', or 'IN_PROGRESS' if the install outlasts `wait`. A failed install throws `PackageInstallError`.
```

## Updating dependencies to newer versions

The engine behind `sf simply package dependencies manage`, without the CLI. Each dependency's new
version is chosen by `mode`: `released` (the latest released version), `latest` (a non-pinned
`LATEST` build), or `interactive`, where your `selectVersion` callback picks from the ranked list.
Packages the Dev Hub doesn't own, dependencies with nothing to choose from, and the project's ignore
list are left as they are. The result is written to `sfdx-project.json`.

```ts
import { updatePackageDependencies } from '@simplysf/simply-package-core';

const results = await updatePackageDependencies({
  connection: devHubConnection,
  project: sfProject,
  mode: 'released',
  onDependency: (event) => {
    if (event.kind === 'selected' && event.changed) console.log(`${event.dependencyDisplayName} → ${event.newAlias}`);
  },
});
```

## Matching another project's dependencies

The engine behind `sf simply package dependencies sync`. It reads another project's
`sfdx-project.json`, from a local folder or any git URL, and gives this project the same versions. It
needs no org, and uses the login your own `git` already has.

```ts
import { syncPackageDependencies } from '@simplysf/simply-package-core';

const { rows, commit } = await syncPackageDependencies({
  projectDir: process.cwd(),
  source: 'git@gitlab.acme.com:salesforce/release-project.git', // or '../release-project'
  sourceRef: 'v2.4.0', // the default is the remote's default branch
  // upgradeOnly: true, // never move a version down
  // addMissing: true, // also add packages only the source has
  // removeExtra: true, // also remove packages the source doesn't have
  dryRun: true, // plan only
});

for (const row of rows) {
  console.log(`${row.package}: ${row.from ?? '-'} → ${row.to ?? '-'} (${row.status})`);
}
```

By default only the versions of packages both projects depend on change. The other differences are
still in `rows`, as `Not in source` and `Not in this project`. Packages the project builds itself, and
those in `plugins.simply.dependencies.ignore`, are left alone. With `upgradeOnly`, so is any version the
source doesn't have a newer one for, as `Not an upgrade`. If the two projects conflict, for example
because the source uses one package at two versions, it throws `DependencySyncConflictError` and writes
nothing.

## Finding where a package is declared

```ts
import { readSfdxProject } from '@simplysf/simply-core';
import { findPackageVersions } from '@simplysf/simply-package-core';

const matches = findPackageVersions(await readSfdxProject(), 'MyPackage');
```

There's one match for each place the package is declared: a package directory of your own, or a dependency.

## Cloning the source of a project's package dependencies

The engine behind `sf simply package dependencies clone`. It needs no org: it reads each
package's `repository` from `plugins.simply.packages` in `sfdx-project.json` and runs your own `git`, so
any host works and your existing SSH keys or credential helper supply access.

```json
{
  "plugins": {
    "simply": {
      "packages": {
        "fflib-apex-common": {
          "repository": {
            "url": "https://github.com/apex-enterprise-patterns/fflib-apex-common.git",
            "ref": "v3.0.0"
          }
        },
        "my-core": {
          "repository": { "url": "git@gitlab.example.internal:salesforce/my-core.git", "ref": "main" }
        }
      }
    }
  }
}
```

A key matches a dependency's `package` value exactly, or up to its first `@`, so `fflib-apex-common`
keeps matching as `dependencies manage` moves the dependency from one version alias to the next.

```ts
import { clonePackageDependencies } from '@simplysf/simply-package-core';

const rows = await clonePackageDependencies({
  projectDir: process.cwd(),
  // outputDir: '..', // the default: one sibling folder per repository
  recursive: true, // also clone dependencies of dependencies
  depth: 1, // shallow clones for review
  progress: { warn: console.warn, stepStart: console.log },
});

for (const row of rows) {
  console.log(`${row.package}: ${row.status}${row.directory ? ` → ${row.directory}` : ''}`);
}
```

## Registering an unlocked package

Creates a 2GP unlocked package in the Dev Hub for one package directory and records it in
`sfdx-project.json`: the alias, plus `package`, `versionName`, and `versionNumber` where the
directory doesn't have them yet. The rest of the file keeps its own formatting, unlike
`Package.create` on its own, which rewrites the file and, for a directory that already names the
package, adds a second entry for the same path. A directory that belongs to another package, and a
name that already has an alias, are refused before anything is created.

```ts
import { registerUnlockedPackage } from '@simplysf/simply-package-core';

const { packageId } = await registerUnlockedPackage({
  connection: devHubConnection,
  project: sfProject,
  name: 'billing-app',
  path: 'sfdx-source/mypf',
  description: 'Billing (MYPF)',
  errorNotificationUsername: 'releases@example.com',
});
```

## Removing components from an installed unlocked package

Setup lets an org take a component out of an installed no-namespace unlocked package without deleting
it (_Installed Packages_ → the package → _View Components_ → _Remove_). Salesforce offers no API for
this, so `removeInstalledPackageComponents` drives that page over a Setup session opened with the
connection's access token. The token needs the `web` or `full` OAuth scope, which `sf org login web`
grants.

Name components the way `package.xml` does. The Metadata API type is case-sensitive; the full name
isn't. A record id works too.

```ts
import { listInstalledPackageComponents, removeInstalledPackageComponents } from '@simplysf/simply-package-core';

const { components } = await listInstalledPackageComponents({ connection, package: 'billing-app' });
console.log(`${components.length} components`);

const { results } = await removeInstalledPackageComponents({
  connection,
  package: 'billing-app',
  components: ['ApexClass:InvoiceService', 'CustomField:Invoice__c.Region__c'],
  onProgress: (result, index, total) => console.log(`${index + 1}/${total} ${result.selector}: ${result.status}`),
});
```

Every selector is resolved before anything is removed: one that names nothing in the org fails the
run with `ComponentNotFoundError`, and nothing is removed. The removals then run concurrently (five
at a time; set `concurrency` to change that), and one reload of the page checks them all. A component
still listed is retried on its own before it reports `failed`. A component that is no longer in the
package reports `not-in-package`, so the same
call can run again safely, for example in every org of a pipeline.

`onProgress` reports each result, but results are only known after that reload, so it can't move
while the removals run. To show progress during them, pass `onRemoveSent(sent, total)`, which is
called as each Remove request returns.

Removing an object doesn't remove its fields, validation rules, or list views from the package: name
those too.

## Building a Dev Hub version-lookup service

```ts
import { buildVersionService } from '@simplysf/simply-package-core';

const versionService = await buildVersionService(connection, sfProject);
const alias = versionService.getVersionAlias('04t000000000001AAA');
```

## Reading and updating package dependencies

```ts
import { buildProjectService } from '@simplysf/simply-package-core';

const projectService = await buildProjectService(sfProject);
const dependenciesByDirectory = projectService.getDependenciesByDirectory();
```
