# @simplysf/simply-permissions-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-permissions-core?label=@simplysf/simply-permissions-core)](https://npmjs.com/@simplysf/simply-permissions-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-permissions-core.svg)](https://npmjs.com/@simplysf/simply-permissions-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Permission set generation from source metadata, permission set XML, and permissions report rendering. This is not a Salesforce CLI plugin — it's the library layer behind [`@simplysf/simply-permissions`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-permissions)'s permission set build/report commands, published separately so it can be imported directly by anything that wants the same rendering (an editor extension, a CI job, a script) without pulling in the CLI framework.

## Install

```bash
npm install @simplysf/simply-permissions-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()` — this package ships ESM only.

## Primary functions

Start here. Each link goes to a worked example in the [simply-permissions-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/).

| You want to…                                                         | Use                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generate permission sets from source metadata                        | [`generatePermissionSets`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#generating-permission-sets-from-source)                                                                                                                                                             |
| Check that committed permission sets still match their source        | [`checkPermissionSets`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#checking-permission-sets-in-ci)                                                                                                                                                                        |
| See why a generated permission set grants what it does               | [`explainPermissionSets`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#explaining-a-generated-permission-set)                                                                                                                                                               |
| Find and load the `*.psbuild.json` files that define permission sets | [`findPermissionSetBuildFiles`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#generating-permission-sets-from-source), [`loadPermissionSetBuildFile`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#generating-permission-sets-from-source) |
| Render an HTML report of permission sets and groups                  | [`buildPermissionsReportHtml`](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#rendering-a-permissions-report)                                                                                                                                                                 |

## Examples

Define each permission set in a `*.psbuild.json` file. The
[guide](https://simplysf.github.io/simply-plugins-core/guides/simply-permissions-core/#generating-permission-sets-from-source)
shows the format.

```ts
import {
  assertUniquePermissionSetNames,
  checkPermissionSets,
  findPermissionSetBuildFiles,
  generatePermissionSets,
  loadPermissionSetBuildFile,
} from '@simplysf/simply-permissions-core';

const files = await findPermissionSetBuildFiles();
const entries = await Promise.all(files.map(async (file) => ({ file, spec: await loadPermissionSetBuildFile(file) })));
assertUniquePermissionSetNames(entries);
const specs = entries.map(({ spec }) => spec);

await generatePermissionSets(specs); // write them

const results = await checkPermissionSets(specs); // or, in CI, check the committed files without writing
if (results.some((result) => result.status !== 'up-to-date')) process.exitCode = 1;
```

```ts
import { buildPermissionSetXml, type PermissionSetTemplateData } from '@simplysf/simply-permissions-core';

const data: PermissionSetTemplateData = {
  label: 'My Permission Set',
  hasActivationRequired: false,
  objectPermissions: [
    {
      object: 'Account',
      allowCreate: true,
      allowDelete: false,
      allowEdit: true,
      allowRead: true,
      modifyAllRecords: false,
      viewAllRecords: true,
      viewAllFields: false,
    },
  ],
  fieldPermissions: [],
  tabSettings: [],
  recordTypeVisibilities: [],
  userPermissions: [],
};

const xml = buildPermissionSetXml(data);
// write xml to a `.permissionset-meta.xml` file
```

```ts
import { buildPermissionsReportHtml } from '@simplysf/simply-permissions-core';

const html = buildPermissionsReportHtml({
  username: 'user@example.com',
  reportDate: new Date().toISOString(),
  groupedData: new Map([['', { permissionSets: [], permissionSetGroups: [] }]]),
});
// write html to a report file
```

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

| Export                                                                                                                                                             | Description                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `generatePermissionSets(specs, onPermissionSet?, onExplanation?)`                                                                                                  | Scans each spec's source directory and writes its permission set.                                                           |
| `checkPermissionSets(specs, onPermissionSet?, onExplanation?)`                                                                                                     | Compares each committed permission set with what would be generated: `up-to-date`, `drifted`, or `missing`. Writes nothing. |
| `explainPermissionSets(specs)`, `findUntrackedSources(explanation)`                                                                                                | Says what access each object got, why, and which files decided it, and picks out the deciding files git doesn't track.      |
| `findPermissionSetBuildFiles()`, `loadPermissionSetBuildFile(filePath)`, `assertUniquePermissionSetNames(entries)`                                                 | Finds the `*.psbuild.json` files under the current directory, loads and validates one, and refuses two that share a name.   |
| `scanPermissionSetSource(directory)`, `compilePermissionSet(scan, options)`, `writePermissionSet(data, name, directory)`, `loadPermissionSetBuildConfig(filePath)` | The steps `generatePermissionSets` is made of, and the overrides-file loader.                                               |
| `PermissionSetBuildError`, `PERMISSION_SET_BUILD_FILE_SUFFIX`, `PermissionSetBuildFileSchema`, `PermissionSetBuildConfigSchema`                                    | The error these throw, with a `code`; the build-file suffix; and the zod schemas for a build file and an overrides file.    |
| `buildPermissionSetXml(data)`                                                                                                                                      | Pure function: renders a complete `PermissionSet` metadata XML document from typed template data.                           |
| `buildPermissionsReportHtml(options)`                                                                                                                              | Pure function: renders a self-contained HTML report of permission sets/groups, grouped by package.                          |
| `ObjectPermission`, `FieldPermission`, `TabSetting`, `RecordTypeVisibility`, `UserPermission`, `PermissionSetTemplateData`                                         | Types for `buildPermissionSetXml`'s input.                                                                                  |
| `ObjectPermissionEntry`, `FieldPermissionEntry`, `PermissionSetReportEntry`, `PermissionSetGroupReportEntry`, `GroupedPermissionsData`                             | Types for `buildPermissionsReportHtml`'s input.                                                                             |

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
| `scanPermissionSetSource(directory)` | Scans a source directory for custom objects, permissionable fields, tabs, and record types, recording the file each object and field came from and the fields left out as required or master-detail. Like `sf project deploy start`, it honors `.forceignore` but not `.gitignore`. |
| `compilePermissionSet(scan, options)` | Pure function: applies a `type` baseline (`read-only`/`view-all`/`modify-all`) and overrides to a scan, returning `PermissionSetTemplateData`. |
| `writePermissionSet(data, name, output)` | Renders and writes `<output>/<name>.permissionset-meta.xml`. An existing file keeps its line endings (LF or CRLF) and final newline; a new one is LF. |
| `loadPermissionSetBuildConfig(filePath)` | Loads and validates an overrides file (`PermissionSetBuildConfigSchema`). |
| `loadPermissionSetBuildFile(filePath)` | Loads and validates a permission set build file (`PermissionSetBuildFileSchema`), which defines one permission set, into a `PermissionSetSpec`: a referenced overrides file loaded, the source directory checked. A file in the pre-0.7 `permissionSets` list format is rejected with `legacy-format`. |
| `assertUniquePermissionSetNames(entries)` | Throws `duplicate-name` if two `{ file, spec }` entries declare the same permission set name, naming both files. |
| `findPermissionSetBuildFiles()` | Every `*.psbuild.json` file under the current directory, as sorted `/`-separated relative paths. Doesn't descend into `node_modules`, `.git`, `.sf`, or `.sfdx`, or follow symbolic links. |
| `generatePermissionSets(specs, onPermissionSet?, onExplanation?)` | Builds and writes each spec, scanning each distinct source directory once. With `onExplanation`, also passes each spec's `PermissionSetExplanation` to it, at the cost of a git lookup per source directory. |
| `checkPermissionSets(specs, onPermissionSet?, onExplanation?)` | Builds each spec as `generatePermissionSets` does but writes nothing: compares it with the file at its output path and reports `up-to-date`, `drifted`, or `missing`. Formatting differences (indentation, line endings, comments) aren't drift. `onExplanation` as for `generatePermissionSets`. |
| `explainPermissionSets(specs, onPermissionSet?)` | Builds each spec as `generatePermissionSets` does but writes nothing: returns, per spec, one `ObjectAccessDecision` per object saying whether its fields are granted by `viewAllFields`, by field permissions, or not at all; why (`baseline`, `no-object-metadata`, `config-override`, `config-only`); and which source files decided it, with each file's git status (`tracked`, `untracked`, `ignored`, `unknown`). |
| `findUntrackedSources(explanation)` | The deciding files in an explanation that git doesn't track (`untracked` or `ignored`): usually metadata left behind by `sf project retrieve start`, which changes the generated permission set but isn't in anyone else's checkout. |
| `PermissionSetBuildError` | Thrown by the above with a structural `code` (`scan-failed`, `invalid-config`, `config-not-found`, `directory-not-found`, `legacy-format`, `duplicate-name`) and `args`. |
| `PermissionSetBuildConfigSchema`, `PermissionSetBuildFileSchema` | zod schemas for the overrides file and the permission set build file. |
| `PERMISSION_SET_BUILD_FILE_SUFFIX` | `'.psbuild.json'`, the suffix that marks a permission set build file, which `findPermissionSetBuildFiles` (and so `sf simply cicd build check-permission-sets` and a flagless `sf simply permissions build`) discovers files by. `loadPermissionSetBuildFile` accepts any name. |
| `PermissionSetExplanation`, `ObjectAccessDecision`, `FieldAccess`, `FieldAccessReason`, `SourceFile`, `GitFileStatus`, `OmittedField`, `UntrackedSource` | Types for `explainPermissionSets` and `findUntrackedSources`. |
| `PermissionSetType`, `PermissionSetSourceScan`, `PermissionSetBuildOptions`, `PermissionSetSpec`, `PermissionSetBuildResult`, `PermissionSetCheckResult`, `PermissionSetCheckStatus`, `PermissionSetBuildErrorCode`, `PermissionSetBuildConfig`, `PermissionSetBuildFile` | Types for the permission set build functions. |
