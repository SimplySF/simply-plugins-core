# @simplysf/simply-data-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-data-core?label=@simplysf/simply-data-core)](https://npmjs.com/@simplysf/simply-data-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-data-core.svg)](https://npmjs.com/@simplysf/simply-data-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Content Version upload/download, Content Note bulk upload, and CSV row counting logic. This is not a Salesforce CLI plugin — it's the library layer behind [`@simplysf/simply-data`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-data)'s file commands, published separately so it can be imported directly by anything that wants the same logic (an editor extension, a CI job, a script) without pulling in the CLI framework.

## Install

```bash
npm install @simplysf/simply-data-core
```

Requires Node.js `>=22` and either `"type": "module"` or a dynamic `import()` — this package ships ESM only.

## Primary functions

Start here. Each link goes to a worked example in the [simply-data-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/).

| You want to…                                                               | Use                                                                                                                                               |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Insert, update, upsert, or delete records through the REST or Bulk API     | [`importRecords`](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/#importing-records-with-a-choice-of-api)                 |
| Export a query to a CSV file, choosing the API, delimiter, and line ending | [`exportRecords`](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/#exporting-a-query-to-csv)                               |
| Upload a file to an org                                                    | [`uploadContentVersion`](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/#uploading-and-downloading-files)                 |
| Download a file from an org                                                | [`downloadContentVersion`](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/#uploading-and-downloading-files)               |
| Create many notes and link each to its record                              | [`uploadContentNotes`](https://simplysf.github.io/simply-plugins-core/guides/simply-data-core/#bulk-creating-content-notes-linked-by-external-id) |

## Examples

```ts
import { uploadContentVersion, downloadContentVersion } from '@simplysf/simply-data-core';

const contentVersion = await uploadContentVersion(connection, './report.pdf');
const filePath = await downloadContentVersion(connection, contentVersionDownload, './downloads');
```

## Importing and exporting records

`importRecords` exists for the loads Bulk API 2.0 can't tune. Which API to pick depends on the
failure:

| Symptom                                        | Use                                  | Why                                                                                     |
| ---------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------- |
| CPU, SOQL, or DML limit errors from automation | `api: 'rest'`, `batchSize` below 200 | Each REST request is one transaction. Bulk APIs always run automation in chunks of 200. |
| `UNABLE_TO_LOCK_ROW`                           | `api: 'bulk'`, `serial: true`        | Batches run one after another, so they don't compete for a parent's lock.               |
| A batch exceeds the 10-minute processing limit | `api: 'bulk'`, a smaller `batchSize` | Smaller batches each finish in time.                                                    |
| Nothing is failing                             | `api: 'bulk2'`                       | Fewest requests, no tuning.                                                             |

```ts
import { importRecords } from '@simplysf/simply-data-core';

for await (const result of importRecords(connection, './contacts.csv', {
  sobject: 'Contact',
  operation: 'upsert',
  externalIdField: 'Legacy_Id__c',
  api: 'rest',
  batchSize: 50,
})) {
  if (!result.success) console.error(result.record.Legacy_Id__c, result.error);
}
```

Per-record failures are results, not exceptions. A whole REST request or Bulk API v1 batch that fails
marks each of its records failed and the import continues. A Bulk API 2.0 job that doesn't finish
throws `BulkJobIncompleteError`, naming the job. REST and Bulk API v1 yield results in input order;
Bulk API 2.0 doesn't, and each result's `record` is the row as the API returns it (only `Id`, for
deletes). Set `matchInput: true` to get your own record back instead, at the cost of holding them all in memory
until the job ends. `result.errors` has each failure's `code`, `message`, and `fields`.

Pass a CSV file's path, with `columnDelimiter` if it isn't comma-separated, or the records themselves. Records can be
an array or any iterable, and their values text or JavaScript values. The `api` you choose
decides how a field is cleared:

| Value                       | `rest`                            | `bulk` and `bulk2`                |
| --------------------------- | --------------------------------- | --------------------------------- |
| `null`                      | Clears the field                  | Clears the field (sent as `#N/A`) |
| `'#N/A'`                    | Sent as text                      | Clears the field                  |
| `''`, or a blank CSV cell   | Sent as it is; Salesforce decides | Leaves the field alone            |
| `undefined`, or no such key | Leaves the field alone            | Leaves the field alone            |
| Number, boolean, `Date`     | Sent as that value                | Sent as text                      |

Parents can be nested, `Account: { External__c }`, or dotted, `Account.External__c`. For a date-only field, pass
`'YYYY-MM-DD'` text. A record with `NaN`, infinity, or an array fails without being sent, and the others go on.

**Upgrading from 1.x:** blank values used to be left out over REST, and are now sent, so they can clear
fields. If a CSV has blank cells that should leave the field alone, remove the column or use a Bulk API.

Records don't all need the same keys. Bulk API 2.0 needs its columns up front, though, so `importRecords`
reads them from the first 2,000 records; if a later record has another column, the job is aborted with
`UnexpectedColumnError`.

```ts
import { exportRecords } from '@simplysf/simply-data-core';

const { recordCount } = await exportRecords(connection, 'SELECT Id, Name, Owner.Name FROM Account', './accounts.csv', {
  api: 'rest', // or 'auto' (the default) or 'bulk2'
  columnDelimiter: 'SEMICOLON',
  lineEnding: 'CRLF',
});
```

```ts
import { countCsvRows, requestsForQuery, REQUESTS_PER_UPLOAD } from '@simplysf/simply-data-core';

const rowCount = await countCsvRows('./records.csv');
const plannedRequests = requestsForQuery(rowCount) + rowCount * REQUESTS_PER_UPLOAD;
```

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

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. Removing or renaming an export is a breaking change; see [`src/index.ts`](src/index.ts).

| Export                                                                                                                                                                                                                        | Description                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `uploadContentVersion(connection, filePath, title?, firstPublishLocationId?)`                                                                                                                                                 | Uploads a local file as a new `ContentVersion`, re-queried to include `ContentDocumentId`.                                                                                                       |
| `downloadContentVersion(connection, contentVersionDownload, downloadDirectory)`                                                                                                                                               | Downloads a `ContentVersion`'s file data to a local directory.                                                                                                                                   |
| `countCsvRows(filePath, options?)`                                                                                                                                                                                            | Counts the data rows in a CSV, excluding its header. `options.columnDelimiter` as for `readCsvRecords`.                                                                                          |
| `readCsvRecords(filePath, options?)`                                                                                                                                                                                          | Streams a CSV's rows as string-valued records keyed by the header, to filter or change them before an import. Strips a BOM; detects line endings.                                                |
| `importRecords(connection, filePath \| records, options)`                                                                                                                                                                     | Writes a CSV file, or records with text or JavaScript values, through REST, Bulk API v1, or Bulk API 2.0, with a batch size and serial mode where the API has them. Yields each record's result. |
| `validateImportOptions(options)` / `validateImportColumns(options, columns)`                                                                                                                                                  | The checks `importRecords` makes before any request, for callers that want to fail earlier.                                                                                                      |
| `estimateImportRequests(api, rowCount, batchSize?)`                                                                                                                                                                           | Estimates an import's API requests, for a budget check. Polling isn't counted.                                                                                                                   |
| `exportRecords(connection, soql, outputPath, options?)`                                                                                                                                                                       | Runs a query through REST, Bulk API 2.0, or the automatic choice, and writes a CSV with the chosen delimiter and line ending.                                                                    |
| `selectColumns(soql)`                                                                                                                                                                                                         | The CSV columns a query produces, named as Salesforce names them. Rejects subqueries and `TYPEOF`.                                                                                               |
| `toRestRecord(record)`                                                                                                                                                                                                        | Turns a CSV row into an sObject Collections record: dotted relationship columns nested, `null` and blanks kept, `undefined` dropped.                                                             |
| `IMPORT_APIS`, `IMPORT_OPERATIONS`, `MAX_BATCH_SIZE`, `EXPORT_APIS`, `COLUMN_DELIMITERS`                                                                                                                                      | The allowed values, for flag `options`.                                                                                                                                                          |
| `ImportApi`, `ImportOperation`, `ImportRecordsOptions`, `ImportRecordResult`, `ImportRecordError`, `ExportApi`, `ExportRecordsOptions`, `ExportRecordsResult`, `ColumnDelimiter`, `LineEnding`, `CsvRecord`, `CsvReadOptions` | Types for the import and export functions.                                                                                                                                                       |
| `requestsForQuery(recordCount)`                                                                                                                                                                                               | Estimates the API requests a record query costs, including its `queryMore` round trips.                                                                                                          |
| `REQUESTS_PER_UPLOAD`                                                                                                                                                                                                         | API requests consumed per file uploaded (`2`).                                                                                                                                                   |
| `REQUESTS_PER_DOWNLOAD`                                                                                                                                                                                                       | API requests consumed per file downloaded (`1`).                                                                                                                                                 |
| `QUERY_BATCH_SIZE`                                                                                                                                                                                                            | Records jsforce returns per query round trip.                                                                                                                                                    |
| `createBoundary()`                                                                                                                                                                                                            | Generates a multipart boundary string.                                                                                                                                                           |
| `escapeHeaderFilename(filename)`                                                                                                                                                                                              | Escapes a filename for inclusion in a `Content-Disposition` header.                                                                                                                              |
| `contentVersionMultipart(options)`                                                                                                                                                                                            | Builds the `multipart/form-data` body for a `ContentVersion` create request.                                                                                                                     |
| `createContentNote(connection, input, linkedEntityId)`                                                                                                                                                                        | Creates one `ContentNote` and links it to a record via `ContentDocumentLink`.                                                                                                                    |
| `uploadContentNotes(connection, inputs, linkedEntityIdsByExternalId, options?)`                                                                                                                                               | Creates a stream of `ContentNote`s with bounded concurrency, resolving each one's parent record from a lookup map.                                                                               |
| `ContentVersion`, `ContentVersionCreateRequest`, `ContentVersionCreateResult`, `ContentVersionDownload`, `ContentVersionToUpload`, `ContentVersionMultipart`                                                                  | Types for the `ContentVersion` upload/download functions and the multipart body builder.                                                                                                         |
| `ContentNoteInput`, `ContentNoteResult`, `ContentNoteSuccessResult`, `ContentNoteErrorResult`, `UploadContentNotesOptions`                                                                                                    | Input, per-note result, and option types for `createContentNote`/`uploadContentNotes`.                                                                                                           |

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
