---
title: Find a function
description: The primary functions in every Simply Plugins Core package, listed by what you want to do.
---

The packages export hundreds of names, but most projects need only the ones on this page. Find the task,
then follow the link to a worked example. Everything else is in the API Reference section of the sidebar.

## Records and files

### simply-core

Query, export, retry, and other everyday helpers. [Guide](/guides/simply-core/) · [API](/api/simply-core/readme/)

| You want to…                                                         | Use                                                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Loop over any SOQL query, small or huge, as JavaScript values        | [`queryTyped`](/guides/simply-core/#querying-records)                                          |
| Loop over any SOQL query as CSV text                                 | [`queryRecords`](/guides/simply-core/#querying-records-as-csv-text)                            |
| Write records to a CSV file                                          | [`writeRecordsToCsvFile`](/guides/simply-core/#exporting-to-csv)                               |
| Filter a query on a long list of IDs or names                        | [`chunkedInQuery`](/guides/simply-core/#filtering-on-a-long-list-of-values)                    |
| Run async work over many items, a few at a time                      | [`mapConcurrent`](/guides/simply-core/#running-work-in-batches)                                |
| Retry a flaky call, waiting longer each time                         | [`retryWithBackoff`](/guides/simply-core/#retrying-a-flaky-call)                               |
| Check that a run fits in the org's remaining daily API requests      | [`checkApiBudget`](/guides/simply-core/#checking-the-daily-api-budget)                         |
| Work with branches, merge requests, and releases on GitHub or GitLab | [`createVcsProvider`](/guides/simply-core/#talking-to-github-or-gitlab)                        |
| Log in to an org with a Connected App's client credentials           | [`authenticateClientCredentials`](/guides/simply-core/#authenticating-with-client-credentials) |

### simply-data-core

Import and export records, files, and notes. [Guide](/guides/simply-data-core/) · [API](/api/simply-data-core/readme/)

| You want to…                                                               | Use                                                                                                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Insert, update, upsert, or delete records through the REST or Bulk API     | [`importRecords`](/guides/simply-data-core/#importing-records-with-a-choice-of-api)                 |
| Read a CSV file as records, ready to import                                | [`readCsvRecords`](/guides/simply-data-core/#importing-records-with-a-choice-of-api)                |
| Export a query to a CSV file, choosing the API, delimiter, and line ending | [`exportRecords`](/guides/simply-data-core/#exporting-a-query-to-csv)                               |
| Upload a file to an org                                                    | [`uploadContentVersion`](/guides/simply-data-core/#uploading-and-downloading-files)                 |
| Download a file from an org                                                | [`downloadContentVersion`](/guides/simply-data-core/#uploading-and-downloading-files)               |
| Create many notes and link each to its record                              | [`uploadContentNotes`](/guides/simply-data-core/#bulk-creating-content-notes-linked-by-external-id) |

### simply-analytics-core

Turn a Salesforce report into SOQL. [Guide](/guides/simply-analytics-core/) · [API](/api/simply-analytics-core/readme/)

| You want to…                                                    | Use                                                                                                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turn a report into the SOQL query for the same records          | [`reportToSoql`](/guides/simply-analytics-core/#converting-a-report-from-an-org)                                                                                                 |
| Read a report from an org                                       | [`readOrgReport`](/guides/simply-analytics-core/#converting-a-report-from-an-org)                                                                                                |
| Read a report from a `.report-meta.xml` file                    | [`parseReport`](/guides/simply-analytics-core/#converting-a-report-from-source)                                                                                                  |
| Tell the conversion about your fields, from an org or a project | [`orgSchemaResolver`](/guides/simply-analytics-core/#converting-a-report-from-source), [`projectSchemaResolver`](/guides/simply-analytics-core/#converting-a-report-from-source) |

### simply-sobject-core

Work with field history and relationship fields. [Guide](/guides/simply-sobject-core/) · [API](/api/simply-sobject-core/readme/)

| You want to…                                                                      | Use                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find an object's field history object and the field that points to its parent     | [`getHistoryObjectName`](/guides/simply-sobject-core/#deriving-a-field-history-objects-name-and-parent-lookup), [`getParentIdField`](/guides/simply-sobject-core/#deriving-a-field-history-objects-name-and-parent-lookup) |
| Turn a saved filter into a SOQL `WHERE` clause                                    | [`buildWhereClause`](/guides/simply-sobject-core/#filtering-field-history-records)                                                                                                                                         |
| Apply the parts of that filter SOQL can't                                         | [`recordMatchesClientFilters`](/guides/simply-sobject-core/#filtering-field-history-records)                                                                                                                               |
| Find the readable parent fields of an object's lookups, such as `RecordType.Name` | [`discoverRelationshipFields`](/guides/simply-sobject-core/#discovering-relationship-fields)                                                                                                                               |

## Orgs and metadata

### simply-apex-core

Run Apex and Apex tests, and manage debug logs. [Guide](/guides/simply-apex-core/) · [API](/api/simply-apex-core/readme/)

| You want to…                                            | Use                                                                                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run a file of anonymous Apex                            | [`executeApex`](/guides/simply-apex-core/#executing-anonymous-apex)                                                                                      |
| Run Apex tests and save JUnit, JSON, and coverage files | [`runApexTestsWithResults`](/guides/simply-apex-core/#running-apex-tests)                                                                                |
| Build a test suite from the test classes in your source | [`generateApexTestSuite`](/guides/simply-apex-core/#generating-an-apex-test-suite-from-source)                                                           |
| Turn on debug logs for a user                           | [`setupApexTrace`](/guides/simply-apex-core/#setting-up-a-trace-flag)                                                                                    |
| Keep noisy classes out of debug logs                    | [`silenceApexClasses`](/guides/simply-apex-core/#silencing-noisy-framework-classes-in-debug-logs)                                                        |
| Find and delete debug logs                              | [`queryApexLogIdsViaRest`](/guides/simply-apex-core/#purging-debug-logs), [`deleteApexLogsViaCollections`](/guides/simply-apex-core/#purging-debug-logs) |

### simply-flow-core

Delete Flows and old Flow versions. [Guide](/guides/simply-flow-core/) · [API](/api/simply-flow-core/readme/)

| You want to…                                    | Use                                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| Deactivate and delete Flows, with every version | [`deleteFlows`](/guides/simply-flow-core/#deleting-flows-before-a-destructive-deploy)   |
| Delete the obsolete versions of your Flows      | [`pruneObsoleteFlowVersions`](/guides/simply-flow-core/#pruning-obsolete-flow-versions) |
| List the Flows in your source                   | [`findFlowNamesInSource`](/guides/simply-flow-core/#pruning-obsolete-flow-versions)     |

### simply-permissions-core

Generate and check permission sets from source. [Guide](/guides/simply-permissions-core/) · [API](/api/simply-permissions-core/readme/)

| You want to…                                                         | Use                                                                                                                                                                                                               |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Generate permission sets from source metadata                        | [`generatePermissionSets`](/guides/simply-permissions-core/#generating-permission-sets-from-source)                                                                                                               |
| Check that committed permission sets still match their source        | [`checkPermissionSets`](/guides/simply-permissions-core/#checking-permission-sets-in-ci)                                                                                                                          |
| See why a generated permission set grants what it does               | [`explainPermissionSets`](/guides/simply-permissions-core/#explaining-a-generated-permission-set)                                                                                                                 |
| Find and load the `*.psbuild.json` files that define permission sets | [`findPermissionSetBuildFiles`](/guides/simply-permissions-core/#generating-permission-sets-from-source), [`loadPermissionSetBuildFile`](/guides/simply-permissions-core/#generating-permission-sets-from-source) |
| Render an HTML report of permission sets and groups                  | [`buildPermissionsReportHtml`](/guides/simply-permissions-core/#rendering-a-permissions-report)                                                                                                                   |

### simply-aep-core

Read, check, and generate fflib and AT4DX code and bindings. [Guide](/guides/simply-aep-core/) · [API](/api/simply-aep-core/readme/)

| You want to…                                        | Use                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read AT4DX bindings from source or from an org      | [`scanLocalBindings`](/guides/simply-aep-core/#scanning-local-force-app-source-for-at4dx-bindings), [`scanOrgBindings`](/guides/simply-aep-core/#scanning-local-force-app-source-for-at4dx-bindings)                                                                      |
| See which binding wins for each interface or object | [`resolveBindings`](/guides/simply-aep-core/#scanning-local-force-app-source-for-at4dx-bindings)                                                                                                                                                                          |
| Find broken, duplicate, or ambiguous bindings       | [`validateBindings`](/guides/simply-aep-core/#validating-bindings-for-problems)                                                                                                                                                                                           |
| Create or change a binding, in source or in an org  | [`createBinding`](/guides/simply-aep-core/#creating-and-updating-a-binding), [`updateBinding`](/guides/simply-aep-core/#creating-and-updating-a-binding)                                                                                                                  |
| Generate an fflib or AT4DX layer, with its tests    | [`generateSelector`](/guides/simply-aep-core/#generating-a-layer), [`generateDomain`](/guides/simply-aep-core/#generating-a-layer), [`generateService`](/guides/simply-aep-core/#generating-a-layer), [`generateUnitOfWork`](/guides/simply-aep-core/#generating-a-layer) |
| See which consumers would receive a platform event  | [`resolvePlatformEventDistribution`](/guides/simply-aep-core/#simulating-platform-event-distribution)                                                                                                                                                                     |

### simply-community-core

Publish Experience Cloud sites and change their domains. [Guide](/guides/simply-community-core/) · [API](/api/simply-community-core/readme/)

| You want to…                                    | Use                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Find a site by name                             | [`queryNetworkByName`](/guides/simply-community-core/#publishing-a-community)                |
| Publish a site and wait for it to finish        | [`publishCommunity`](/guides/simply-community-core/#publishing-a-community)                  |
| Check whether a custom domain exists in the org | [`verifyDomain`](/guides/simply-community-core/#verifying-a-custom-domain)                   |
| Set a site's custom domain in its metadata      | [`patchCustomSiteXml`](/guides/simply-community-core/#finding-and-patching-a-sites-metadata) |
| Deploy just the files you changed               | [`deployChangedFiles`](/guides/simply-community-core/#deploying-the-files-you-changed)       |

### simply-settings-core

Set up State and Country/Territory picklists. [Guide](/guides/simply-settings-core/) · [API](/api/simply-settings-core/readme/)

| You want to…                                  | Use                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Download the ISO list of states and provinces | [`fetchIsoCodesStateDefinitions`](/guides/simply-settings-core/#describing-the-states-you-want) |
| Read your own list of states from JSON        | [`parseStateDefinitions`](/guides/simply-settings-core/#describing-the-states-you-want)         |
| Create the states an org is missing           | [`createStates`](/guides/simply-settings-core/#creating-missing-states)                         |
| Make states active and visible                | [`activateStates`](/guides/simply-settings-core/#activating-states)                             |

## Packages, projects, and pipelines

### simply-package-core

Install, update, and manage unlocked packages. [Guide](/guides/simply-package-core/) · [API](/api/simply-package-core/readme/)

| You want to…                                                         | Use                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Install every package a project depends on                           | [`installPackageDependencies`](/guides/simply-package-core/#installing-a-projects-package-dependencies)                   |
| Install one package version                                          | [`installPackageVersion`](/guides/simply-package-core/#installing-one-package-version)                                    |
| Move a project's dependencies to newer versions                      | [`updatePackageDependencies`](/guides/simply-package-core/#updating-dependencies-to-newer-versions)                       |
| Look up which version of a package a project uses                    | [`findPackageVersions`](/guides/simply-package-core/#finding-where-a-package-is-declared)                                 |
| Clone the source of a project's dependencies                         | [`clonePackageDependencies`](/guides/simply-package-core/#cloning-the-source-of-a-projects-package-dependencies)          |
| Create an unlocked package in a Dev Hub                              | [`registerUnlockedPackage`](/guides/simply-package-core/#registering-an-unlocked-package)                                 |
| Take components out of an installed package, keeping them in the org | [`removeInstalledPackageComponents`](/guides/simply-package-core/#removing-components-from-an-installed-unlocked-package) |

### simply-project-core

Create release branches and keep them in sync. [Guide](/guides/simply-project-core/) · [API](/api/simply-project-core/readme/)

| You want to…                                         | Use                                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Cut the next release branch, with its version bumped | [`createRelease`](/guides/simply-project-core/#cutting-a-release-branch)                                  |
| Merge each release branch into the next one          | [`rollForward`](/guides/simply-project-core/#rolling-release-branches-forward)                            |
| Connect `createRelease` to GitHub or GitLab          | [`resolveReleaseVcs`](/guides/simply-project-core/#publishing-the-release-and-setting-the-default-branch) |

### simply-project-init-core

Create a new project from a template. [Guide](/guides/simply-project-init-core/) · [API](/api/simply-project-init-core/readme/)

| You want to…                                                            | Use                                                                                        |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Create a project from a template, from repository to registered package | [`initProject`](/guides/simply-project-init-core/#creating-a-project-end-to-end)           |
| Host the new project on GitLab                                          | [`gitlabProjectHost`](/guides/simply-project-init-core/#creating-a-project-end-to-end)     |
| Fill in a template's placeholders in a local folder                     | [`customizeTemplate`](/guides/simply-project-init-core/#customizing-a-template-on-its-own) |

### simply-project-setup-core

Keep project files and dependencies standard. [Guide](/guides/simply-project-setup-core/) · [API](/api/simply-project-setup-core/readme/)

| You want to…                                                        | Use                                                                                                         |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Decide which features a project gets                                | [`resolveSetupConfig`](/guides/simply-project-setup-core/#resolving-which-features-to-apply)                |
| Copy template files into a project, keeping the project's own edits | [`standardizeFiles`](/guides/simply-project-setup-core/#copying-template-packs-and-composing-gitignore)     |
| Add each feature's dependencies to `package.json`                   | [`writeDependencies`](/guides/simply-project-setup-core/#merging-dependencies-and-packagejson-scripts)      |
| Set the standard `package.json` scripts and fields                  | [`standardizePackageJson`](/guides/simply-project-setup-core/#merging-dependencies-and-packagejson-scripts) |

### simply-cicd-core

Run the build, deploy, release, and notify stages of a pipeline. [Guide](/guides/simply-cicd-core/) · [API](/api/simply-cicd-core/readme/)

| You want to…                                               | Use                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a scratch org for a build                           | [`createScratchOrg`](/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org)                                                                                                                                                                                  |
| Prepare that scratch org and run its Apex tests            | [`installDependencies`](/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org), [`pushToScratch`](/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org), [`runScratchApexTests`](/guides/simply-cicd-core/#building-and-testing-in-a-scratch-org) |
| Create a package version and tag it                        | [`createPackageVersion`](/guides/simply-cicd-core/#creating-a-package-version)                                                                                                                                                                                         |
| Run a deploy stage for a single-package project            | [`deployProject`](/guides/simply-cicd-core/#deploying)                                                                                                                                                                                                                 |
| Run a deploy stage for a multi-package (happy-soup) org    | [`deployHappySoup`](/guides/simply-cicd-core/#deploying)                                                                                                                                                                                                               |
| Post a build result to Microsoft Teams                     | [`sendBuildNotification`](/guides/simply-cicd-core/#sending-a-build-notification)                                                                                                                                                                                      |
| Open a happy-soup release                                  | [`createReleaseBranch`](/guides/simply-cicd-core/#opening-a-happy-soup-release)                                                                                                                                                                                        |
| Merge a happy-soup release after production                | [`mergeReleaseMergeRequest`](/guides/simply-cicd-core/#merging-a-happy-soup-release-after-production)                                                                                                                                                                  |
| Bring environment branches up to date with production      | [`syncEnvironmentBranches`](/guides/simply-cicd-core/#syncing-environment-branches-after-production)                                                                                                                                                                   |
| Find and link the Jira or GitLab issues in commit messages | [`createAlmProvider`](/guides/simply-cicd-core/#linking-commits-to-alm-issues)                                                                                                                                                                                         |

## Documents and reports

### simply-document-core

Render release and design documents and ERDs. [Guide](/guides/simply-document-core/) · [API](/api/simply-document-core/readme/)

| You want to…                                      | Use                                                                                                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Draw an entity relationship diagram in Mermaid    | [`buildEntityRelationshipDiagramMarkdown`](/guides/simply-document-core/#entity-relationship-diagrams)    |
| Render a change report for Confluence             | [`buildChangeReportHtml`](/guides/simply-document-core/#rendering-a-change-report)                        |
| Render a technical design document for Confluence | [`buildTechnicalDesignDocumentHtml`](/guides/simply-document-core/#rendering-a-technical-design-document) |

### simply-schema-core

Read object definitions from Excel and render schema reports. [Guide](/guides/simply-schema-core/) · [API](/api/simply-schema-core/readme/)

| You want to…                                                                    | Use                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Render an interactive report of objects and their relationships                 | [`buildSchemaReportHtml`](/guides/simply-schema-core/#rendering-an-interactive-schema-report)                                                                                                                                                    |
| Read an object's definition, fields, and picklist values from an Excel workbook | [`getObjectInfo`](/guides/simply-schema-core/#parsing-an-excel-schema-workbook), [`getFieldInfo`](/guides/simply-schema-core/#parsing-an-excel-schema-workbook), [`getValuesInfo`](/guides/simply-schema-core/#parsing-an-excel-schema-workbook) |

### simply-report

Build your own standalone HTML reports. [Guide](/guides/simply-report/) · [API](/api/simply-report/readme/)

| You want to…                                      | Use                                                                                          |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Wrap your content in a complete, styled HTML page | [`renderReportPage`](/guides/simply-report/#wrapping-a-report-body-in-the-shared-page-frame) |
| Compile report templates that escape org data     | [`createReportHandlebars`](/guides/simply-report/#compiling-your-own-report-template)        |
