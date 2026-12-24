---
title: simply-data-core
description: Usage examples for @simplysf/simply-data-core.
---

Record import and export with a choice of API, Content Version upload/download, Content Note bulk
upload, and CSV row counting logic. Full
signatures and types are in the [API reference](/api/simply-data-core/readme/).

```sh
npm install @simplysf/simply-data-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection` — see
[Get Started](/getting-started/).

## Importing records with a choice of API

`importRecords` writes CSV rows to an object through the REST API (sObject Collections), Bulk API
v1, or Bulk API 2.0. It exists for the loads Bulk API 2.0 can't tune, since Bulk API 2.0 takes no
batch size and always runs in parallel. Pick the API from the failure you're seeing:

| Symptom                                        | Options                              | Why                                                                                        |
| ---------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------ |
| CPU, SOQL, or DML limit errors from automation | `api: 'rest'`, `batchSize` below 200 | Each REST request is one transaction, so triggers and flows see `batchSize` records.       |
| `UNABLE_TO_LOCK_ROW`                           | `api: 'bulk'`, `serial: true`        | The job's batches run one after another, so they don't compete for a parent record's lock. |
| A batch exceeds the 10-minute processing limit | `api: 'bulk'`, a smaller `batchSize` | Smaller batches each finish in time.                                                       |
| Nothing is failing                             | `api: 'bulk2'`                       | Fewest requests and no tuning.                                                             |

:::caution
A smaller **Bulk** batch doesn't reduce what automation sees: Salesforce runs triggers and flows for
Bulk loads in chunks of 200 records, each its own transaction, whatever the batch size. To give
automation fewer records per transaction, use `api: 'rest'`.
:::

```ts
import { importRecords, readCsvRecords } from '@simplysf/simply-data-core';

let failures = 0;
for await (const result of importRecords(connection, readCsvRecords('./contacts.csv'), {
  sobject: 'Contact',
  operation: 'insert', // or 'update', 'upsert', 'delete', 'hard-delete'
  api: 'rest',
  batchSize: 50,
})) {
  if (!result.success) {
    failures++;
    console.error(result.record, result.error);
  }
}
```

What to know:

- **Validation comes first.** Incompatible options (a `batchSize` with `bulk2`, `serial` without `bulk`,
  `hard-delete` over REST, an upsert without `externalIdField`) and a missing `Id` or external ID column
  throw before any request. Call `validateImportOptions` yourself to fail before reading the file.
- **Failures are results.** A record the org rejects comes back with `success: false` and an `error`.
  A whole REST request or Bulk API v1 batch that fails marks each of its records failed, and the import
  continues. A Bulk API 2.0 job that fails or outlives `waitTimeout` throws `BulkJobIncompleteError`
  naming the job, since its results can't be read until it finishes.
- **Order.** REST and Bulk API v1 yield results in input order. Bulk API 2.0 yields successes, then
  failures, then unprocessed records, and each `record` is the row as the API returns it (for deletes,
  only `Id`).
- **Same file on every API.** Relationship columns like `Account.External__c` work everywhere (REST
  sends them as nested objects). Blank cells are skipped everywhere, so a blank can't clear a field.
- **Columns.** Records don't all need the same keys. Bulk API 2.0 needs its columns up front, though, so
  they're read from the first 2,000 records. If a later record has another column, the job is aborted
  with `UnexpectedColumnError`.
- **Memory.** Rows are read lazily, except that Bulk API v1 keeps each batch's rows until its results
  arrive, because it returns results by position.

For an API budget check, `estimateImportRequests(api, rowCount, batchSize)` counts the requests that
are known up front. Polling isn't counted.

## Exporting a query to CSV

```ts
import { exportRecords } from '@simplysf/simply-data-core';

const { recordCount, jobId } = await exportRecords(
  connection,
  'SELECT Id, Name, Owner.Name FROM Account',
  './accounts.csv',
  {
    api: 'auto', // REST at or under 2,000 rows, Bulk API 2.0 above; or force 'rest' or 'bulk2'
    scanAll: false,
    columnDelimiter: 'COMMA',
    lineEnding: 'LF',
  },
);
```

The columns come from the query's `SELECT` list (`selectColumns`), so a column whose relationship is
null in some rows is still in the header. `rest` and `auto` cost one `COUNT()` request before the
query; `bulk2` doesn't. Subqueries and `TYPEOF` are rejected, since they have no CSV form.

## Uploading and downloading files

```ts
import { uploadContentVersion, downloadContentVersion } from '@simplysf/simply-data-core';

const contentVersion = await uploadContentVersion(connection, './report.pdf');

const filePath = await downloadContentVersion(
  connection,
  { ...contentVersion, Error: undefined, FilePath: undefined },
  './downloads',
);
```

## Bulk-creating Content Notes linked by external ID

```ts
import { queryRecords } from '@simplysf/simply-core';
import { uploadContentNotes, type ContentNoteInput } from '@simplysf/simply-data-core';

// Build the external-id -> record-id lookup notes will link against.
const lookup = new Map<string, string>();
for await (const record of queryRecords(connection, 'SELECT Id, Name FROM HRM_Request__c')) {
  lookup.set(record.Name, record.Id);
}

const inputs: ContentNoteInput[] = [
  { content: 'Called the customer back.', title: 'Follow-up', linkedRecordExternalId: 'HRM-00042' },
];

for await (const result of uploadContentNotes(connection, inputs, lookup, { concurrency: 10 })) {
  if (result.status === 'error') {
    console.error(`${result.stage}: ${result.message}`);
  }
}
```

## Counting CSV rows before an upload run

```ts
import { countCsvRows, requestsForQuery, REQUESTS_PER_UPLOAD } from '@simplysf/simply-data-core';

const rowCount = await countCsvRows('./records.csv');
const plannedRequests = requestsForQuery(rowCount) + rowCount * REQUESTS_PER_UPLOAD;
```
