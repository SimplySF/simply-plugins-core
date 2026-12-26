# @simplysf/simply-analytics-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-analytics-core?label=@simplysf/simply-analytics-core)](https://npmjs.com/@simplysf/simply-analytics-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-analytics-core.svg)](https://npmjs.com/@simplysf/simply-analytics-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Converts a Salesforce report into the SOQL query for the same records. The report can come from a
`.report-meta.xml` file or straight from an org. Everything SOQL can express is converted: columns,
filters and their logic, the time frame, "My" scope, standard filters, cross filters, groupings and
sort. Anything SOQL can't express, such as a bucket field or role hierarchy filter, is left out and
listed, so the query never quietly returns different records than it seems to.

It is not a Salesforce CLI plugin. It's the library layer behind
[`@simplysf/simply-analytics`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-analytics)'s
`analytics report soql` command, published separately so anything can import the same logic
without pulling in the CLI framework: an editor extension, a CI job, a script.

## Install

```bash
npm install @simplysf/simply-analytics-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()`. This package ships ESM only.

## Primary functions

Start here. Each link goes to a worked example in the [simply-analytics-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/).

| You want to…                                                    | Use                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Turn a report into the SOQL query for the same records          | [`reportToSoql`](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/#converting-a-report-from-an-org)                                                                                                                                               |
| Read a report from an org                                       | [`readOrgReport`](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/#converting-a-report-from-an-org)                                                                                                                                              |
| Read a report from a `.report-meta.xml` file                    | [`parseReport`](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/#converting-a-report-from-source)                                                                                                                                                |
| Tell the conversion about your fields, from an org or a project | [`orgSchemaResolver`](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/#converting-a-report-from-source), [`projectSchemaResolver`](https://simplysf.github.io/simply-plugins-core/guides/simply-analytics-core/#converting-a-report-from-source) |

## Examples

```ts
import {
  chainResolvers,
  orgSchemaResolver,
  projectSchemaResolver,
  readOrgReport,
  reportToSoql,
} from '@simplysf/simply-analytics-core';

const report = await readOrgReport(connection, 'Sales/Open_Pipeline');
const result = await reportToSoql(report, {
  resolver: chainResolvers(orgSchemaResolver(connection), projectSchemaResolver(process.cwd())),
});
console.log(result.soql);
for (const warning of result.warnings) console.error(`${warning.element}: ${warning.message}`);
```

```ts
import { readFile } from 'node:fs/promises';
import { parseReport, projectSchemaResolver, reportToSoql } from '@simplysf/simply-analytics-core';

const report = parseReport(
  await readFile('force-app/main/default/reports/Sales/Open_Pipeline.report-meta.xml', 'utf8'),
);
// Summary and matrix reports give one row per record by default; `aggregate` groups them instead.
const { soql } = await reportToSoql(report, { resolver: projectSchemaResolver('.'), aggregate: true });
```

Without an org, field types come only from the project's field metadata. A value whose field type
isn't known is written as text, with a `field-type` warning, and "My" scope is left out with a
`scope` warning because there's no running user. Pass an org resolver for an exact conversion.

## What converts

- **Report types:** any custom report type, and the standard types listed in `STANDARD_REPORT_TYPES`.
  An inner-joined custom report type is queried from its deepest inner-joined object; each
  outer-joined object below that becomes a child subquery. Joined reports throw `JoinedReportUnsupported`.
- **Filters:** every operator except `within`, with AND/OR/NOT logic. A condition that can't
  convert is dropped from AND logic on its own; with OR or NOT logic, the whole filter is left out,
  because dropping one condition would widen the results.
- **Time frame:** relative intervals become date literals; custom ranges become two comparisons.
- **Scope:** "My" scopes become `OwnerId = '<running user ID>'`; queue scopes become
  `Owner.Type = 'Queue'`. Team and territory scopes are left out.
- **Groupings and summaries:** with `aggregate`, groupings become `GROUP BY` (date groupings with
  `CALENDAR_*`/`FISCAL_*` functions), with `COUNT(Id)` and each column's summaries. Without it,
  groupings become the sort order.

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

| Export                                                                                        | Description                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `parseReport(xml)`                                                                            | Reads `.report-meta.xml` text into a `ReportDefinition`. Throws `InvalidReportXml` for anything that isn't a `<Report>`.                                                                                                       |
| `readOrgReport(connection, idOrFullName)`                                                     | Reads a report from an org through the Metadata API, by ID (`00O…`) or `<FolderDeveloperName>/<ReportDeveloperName>`. Throws `ReportNotFound`, including for a report in a personal folder, which the Metadata API can't read. |
| `isReportId(value)`                                                                           | Whether a value looks like a report ID.                                                                                                                                                                                        |
| `reportToSoql(report, options?)`                                                              | The conversion. Returns the `soql`, its FROM `object`, the `mode` (`detail`, `parent-child` or `aggregate`), `warnings` for each part left out, and `notices` for each value filled in, such as the running user's ID.         |
| `projectSchemaResolver(projectDir)`                                                           | Reads custom report types and custom fields from an SFDX project's package directories.                                                                                                                                        |
| `orgSchemaResolver(connection)`                                                               | Reads object describes and custom report types from an org, and knows the running user, which "My" scope needs.                                                                                                                |
| `chainResolvers(...resolvers)`, `builtInSchemaResolver()`                                     | Combines resolvers, the first answer winning; the built-in one knows the standard relationships between the supported standard objects.                                                                                        |
| `parseReportType(xml, name)`, `reportFromMetadata(raw)`, `reportTypeFromMetadata(raw, name?)` | Lower-level readers: a `.reportType-meta.xml` file, and `readMetadata`'s object form of either.                                                                                                                                |
| `STANDARD_REPORT_TYPES`, `KNOWN_INTERVALS`                                                    | The standard report types with a column map (`Opportunity`, `AccountList`, `ContactList`, `LeadList`, `CaseList`), and the time frame intervals that convert to date literals.                                                 |

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).
