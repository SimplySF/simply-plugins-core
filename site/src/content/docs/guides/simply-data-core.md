---
title: simply-data-core
description: The primary functions of @simplysf/simply-data-core, with worked examples.
---

Record import and export with a choice of API, Content Version upload/download, Content Note bulk
upload, and CSV row counting logic. Full
signatures and types are in the [API reference](/api/simply-data-core/readme/).

```sh
npm install @simplysf/simply-data-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection` — see
[Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                               | Use                                                                        |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Insert, update, upsert, or delete records through the REST or Bulk API     | [`importRecords`](#importing-records-with-a-choice-of-api)                 |
| Export a query to a CSV file, choosing the API, delimiter, and line ending | [`exportRecords`](#exporting-a-query-to-csv)                               |
| Upload a file to an org                                                    | [`uploadContentVersion`](#uploading-and-downloading-files)                 |
| Download a file from an org                                                | [`downloadContentVersion`](#uploading-and-downloading-files)               |
| Create many notes and link each to its record                              | [`uploadContentNotes`](#bulk-creating-content-notes-linked-by-external-id) |

## Importing records with a choice of API

`importRecords` writes a CSV file, or records from your code, to an object through the REST API (sObject Collections), Bulk API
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
import { importRecords } from '@simplysf/simply-data-core';

let failures = 0;
for await (const result of importRecords(connection, './contacts.csv', {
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

The header row names the fields by API name. If the file isn't comma-separated, add `columnDelimiter`, such as
`'TAB'` or `'SEMICOLON'`. Line endings are detected.

To filter or change rows on the way, read them with `readCsvRecords` and pass the result instead of the path:

```ts
import { readCsvRecords } from '@simplysf/simply-core';
import { importRecords } from '@simplysf/simply-data-core';

async function* withEmail(filePath: string) {
  for await (const row of readCsvRecords(filePath)) {
    if (row.Email) yield { ...row, Email: row.Email.toLowerCase() };
  }
}

const options = { sobject: 'Contact', operation: 'insert', api: 'bulk2' } as const;
for await (const result of importRecords(connection, withEmail('./contacts.csv'), options)) {
  if (!result.success) console.error(result.error);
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
  only `Id`). `matchInput: true` gives you your own record back instead, but holds them all in memory until
  the job ends.
- **Relationships.** Name a parent by its external ID, as a nested object, `Account: { External__c }`, or a
  dotted column, `Account.External__c`. Both work on every API.
- **Errors.** `error` is one line of text. `errors` has each failure's `code`, `message`, and `fields`, so you
  can test for `UNABLE_TO_LOCK_ROW` without reading text.
- **Columns.** Records don't all need the same keys. Bulk API 2.0 needs its columns up front, though, so
  they're read from the first 2,000 records. If a later record has another column, the job is aborted
  with `UnexpectedColumnError`.
- **Memory.** Rows are read lazily, except that Bulk API v1 keeps each batch's rows until its results
  arrive, because it returns results by position.

### Values, and clearing a field

Records can come from a CSV file or any iterable, such as an array, a generator, or `queryTyped`, and can hold JavaScript values as well as
CSV text. How a field is cleared follows the API you chose:

| Value                       | `rest`                            | `bulk` and `bulk2`                |
| --------------------------- | --------------------------------- | --------------------------------- |
| `null`                      | Clears the field                  | Clears the field (sent as `#N/A`) |
| `'#N/A'`                    | Sent as text                      | Clears the field                  |
| `''`, or a blank CSV cell   | Sent as it is; Salesforce decides | Leaves the field alone            |
| `undefined`, or no such key | Leaves the field alone            | Leaves the field alone            |
| Number, boolean, `Date`     | Sent as that value                | Sent as text                      |

```ts
const accounts = [{ Id: '001…', IsActive__c: false, AnnualRevenue: null }];

for await (const result of importRecords(connection, accounts, {
  sobject: 'Account',
  operation: 'update',
  api: 'rest',
})) {
  if (!result.success) console.error(result.record.Id, result.errors);
}
```

For a date-only field, pass `'YYYY-MM-DD'` text rather than a `Date`. A record with `NaN`, infinity, or an array
fails without being sent, with the code `INVALID_VALUE`, and the other records go on.

:::caution[Upgrading from 1.x]
Blank values used to be left out over REST. They're now sent, so they can clear fields. If a CSV has blank
cells that should leave the field alone, remove the column or use a Bulk API.
:::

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
