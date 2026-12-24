# Simply Plugins Core

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

The core Node/TypeScript libraries behind [SimplySF](https://github.com/SimplySF)'s Salesforce CLI plugins, published standalone. Each package is a plain library with no CLI dependency — install it and call its functions directly from a script, an editor extension, a CI job, or any other Node codebase.

## Quick start

Install the package you need. Most functions take a `Connection` from `@salesforce/core`:

```sh
npm install @simplysf/simply-core @salesforce/core
```

```ts
import { Org } from '@salesforce/core';
import { queryTyped } from '@simplysf/simply-core';

const org = await Org.create({ aliasOrUsername: 'my-org' }); // any org you've logged in to with `sf`

type Account = { Id: string; Name: string };
for await (const account of queryTyped<Account>(org.getConnection(), 'SELECT Id, Name FROM Account')) {
  console.log(account.Id, account.Name);
}
```

**Not sure which function you need?** [Find a function](https://simplysf.github.io/simply-plugins-core/functions/) lists the primary ones by what you want to do.

## Packages

Eighteen packages are published to npm independently, so install only the ones you use. Each README opens with that package's primary functions, and the [documentation site](https://simplysf.github.io/simply-plugins-core/) has a guide and API reference for each.

| Package                                                                     | Use it to                                                       | Primary functions                                                                                     |
| --------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [`@simplysf/simply-core`](packages/simply-core)                             | Query, export, retry, and other everyday helpers                | `queryTyped`, `queryRecords`, `writeRecordsToCsvFile`                                                 |
| [`@simplysf/simply-data-core`](packages/simply-data-core)                   | Import and export records, files, and notes                     | `importRecords`, `readCsvRecords`, `exportRecords`                                                    |
| [`@simplysf/simply-analytics-core`](packages/simply-analytics-core)         | Turn a Salesforce report into SOQL                              | `reportToSoql`, `readOrgReport`, `parseReport`                                                        |
| [`@simplysf/simply-sobject-core`](packages/simply-sobject-core)             | Work with field history and relationship fields                 | `getHistoryObjectName`, `buildWhereClause`, `recordMatchesClientFilters`                              |
| [`@simplysf/simply-apex-core`](packages/simply-apex-core)                   | Run Apex and Apex tests, and manage debug logs                  | `executeApex`, `runApexTestsWithResults`, `generateApexTestSuite`                                     |
| [`@simplysf/simply-flow-core`](packages/simply-flow-core)                   | Delete Flows and old Flow versions                              | `deleteFlows`, `pruneObsoleteFlowVersions`, `findFlowNamesInSource`                                   |
| [`@simplysf/simply-permissions-core`](packages/simply-permissions-core)     | Generate and check permission sets from source                  | `generatePermissionSets`, `checkPermissionSets`, `explainPermissionSets`                              |
| [`@simplysf/simply-aep-core`](packages/simply-aep-core)                     | Read, check, and generate fflib and AT4DX code and bindings     | `scanLocalBindings`, `resolveBindings`, `validateBindings`                                            |
| [`@simplysf/simply-community-core`](packages/simply-community-core)         | Publish Experience Cloud sites and change their domains         | `queryNetworkByName`, `publishCommunity`, `verifyDomain`                                              |
| [`@simplysf/simply-settings-core`](packages/simply-settings-core)           | Set up State and Country/Territory picklists                    | `fetchIsoCodesStateDefinitions`, `parseStateDefinitions`, `createStates`                              |
| [`@simplysf/simply-package-core`](packages/simply-package-core)             | Install, update, and manage unlocked packages                   | `installPackageDependencies`, `installPackageVersion`, `updatePackageDependencies`                    |
| [`@simplysf/simply-project-core`](packages/simply-project-core)             | Create release branches and keep them in sync                   | `createRelease`, `rollForward`, `resolveReleaseVcs`                                                   |
| [`@simplysf/simply-project-init-core`](packages/simply-project-init-core)   | Create a new project from a template                            | `initProject`, `gitlabProjectHost`, `customizeTemplate`                                               |
| [`@simplysf/simply-project-setup-core`](packages/simply-project-setup-core) | Keep project files and dependencies standard                    | `resolveSetupConfig`, `standardizeFiles`, `writeDependencies`                                         |
| [`@simplysf/simply-cicd-core`](packages/simply-cicd-core)                   | Run the build, deploy, release, and notify stages of a pipeline | `createScratchOrg`, `installDependencies`, `createPackageVersion`                                     |
| [`@simplysf/simply-document-core`](packages/simply-document-core)           | Render release and design documents and ERDs                    | `buildEntityRelationshipDiagramMarkdown`, `buildChangeReportHtml`, `buildTechnicalDesignDocumentHtml` |
| [`@simplysf/simply-schema-core`](packages/simply-schema-core)               | Read object definitions from Excel and render schema reports    | `buildSchemaReportHtml`, `getObjectInfo`                                                              |
| [`@simplysf/simply-report`](packages/simply-report)                         | Build your own standalone HTML reports                          | `renderReportPage`, `createReportHandlebars`                                                          |

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the repo structure, how to set up and build the project, our commit conventions, and how to submit a pull request. Each package also has its own `CONTRIBUTING.md` covering what's specific to it — read the root one first, then that package's. Please also read our [Code of Conduct](CODE_OF_CONDUCT.md).

## Issues

Please report bugs or request features by [opening an issue](https://github.com/SimplySF/simply-plugins-core/issues) in this repository.

## License

Licensed under the [Apache-2.0](LICENSE.txt) license.
