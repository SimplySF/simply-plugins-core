---
title: simply-analytics-core
description: The primary functions of @simplysf/simply-analytics-core, with worked examples.
---

Report-to-SOQL conversion: turns a Salesforce report, from a `.report-meta.xml` file or an org,
into the SOQL query for the same records. Full signatures and types are in the
[API reference](/api/simply-analytics-core/readme/).

```sh
npm install @simplysf/simply-analytics-core
```

The org examples below assume you already have an authenticated `@salesforce/core` `Connection`, as
described in [Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                    | Use                                                                                                                  |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Turn a report into the SOQL query for the same records          | [`reportToSoql`](#converting-a-report-from-an-org)                                                                   |
| Read a report from an org                                       | [`readOrgReport`](#converting-a-report-from-an-org)                                                                  |
| Read a report from a `.report-meta.xml` file                    | [`parseReport`](#converting-a-report-from-source)                                                                    |
| Tell the conversion about your fields, from an org or a project | [`orgSchemaResolver`](#converting-a-report-from-source), [`projectSchemaResolver`](#converting-a-report-from-source) |

## Converting a report from an org

`readOrgReport` takes a report ID or `<FolderDeveloperName>/<ReportDeveloperName>`. It throws
`ReportNotFound` for a report that doesn't exist, or that's in a personal folder, which the
Metadata API can't read.

```ts
import { orgSchemaResolver, readOrgReport, reportToSoql } from '@simplysf/simply-analytics-core';

const report = await readOrgReport(connection, '00O5e000008AbCdEAF');
const result = await reportToSoql(report, { resolver: orgSchemaResolver(connection) });

console.log(result.soql);
// SELECT Id, Name, Account.Name, Amount, CloseDate
// FROM Opportunity
// WHERE StageName IN ('Prospecting', 'Qualification')
//   AND CloseDate = THIS_FISCAL_YEAR
//   AND OwnerId = '005…'
// ORDER BY Amount DESC
```

The org resolver gives each field's type, so values are written exactly (`Amount > 1000`, not
`Amount > '1000'`), and it knows the running user, whose ID replaces a "My" scope.
`result.notices` says when that happens.

## Converting a report from source

```ts
import { readFile } from 'node:fs/promises';
import { parseReport, projectSchemaResolver, reportToSoql } from '@simplysf/simply-analytics-core';

const xml = await readFile('force-app/main/default/reports/Sales/Pipeline.report-meta.xml', 'utf8');
const result = await reportToSoql(parseReport(xml), { resolver: projectSchemaResolver('.') });
```

The project resolver reads custom report types and custom fields from the project. Standard
fields' types aren't in a project, so a value on one is written as text with a `field-type`
warning, and a "My" scope is left out with a `scope` warning. Chain both resolvers to convert a
source file exactly:

```ts
import { chainResolvers, orgSchemaResolver, projectSchemaResolver } from '@simplysf/simply-analytics-core';

const resolver = chainResolvers(projectSchemaResolver('.'), orgSchemaResolver(connection));
```

## Warnings

Anything SOQL can't express is left out of the query and listed in `result.warnings`, each with a
`code`, the report `element` it came from, and a `message`:

```ts
for (const warning of result.warnings) console.error(`${warning.code}: ${warning.element}: ${warning.message}`);
// bucket-field: column 4 (BucketField_1): BucketField_1 is a bucket field; left out.
// hierarchy-filter: role hierarchy filter: …
```

A tool that must not run an incomplete query can refuse when `warnings` isn't empty; the CLI's
`--strict` flag does exactly that.

## Summary and matrix reports

By default a summary or matrix report converts to one row per record, ordered by its groupings.
`aggregate: true` groups instead, with `COUNT(Id)` and each column's summaries:

```ts
const { soql } = await reportToSoql(report, { resolver, aggregate: true });
// SELECT StageName, CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate), COUNT(Id) RecordCount, SUM(Amount) Amount_Sum
// FROM Opportunity
// GROUP BY StageName, CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate)
// ORDER BY StageName ASC, CALENDAR_YEAR(CloseDate) ASC, CALENDAR_MONTH(CloseDate) ASC
```

`aggregate` throws `AggregateUnsupported` for a tabular report, and for a custom report type whose
outer join needs child subqueries, since SOQL can't group those.
