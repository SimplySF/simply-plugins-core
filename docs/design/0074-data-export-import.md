# 0074 — `simply data export` and `simply data import`: the `simply-data-core` engine

**Status:** Implemented (core); the `simply-data` commands follow the first release with it
**Package:** `packages/simply-data-core` (the export/import engine, here); `packages/simply-data` (the
commands, in [`simply-plugins`](https://github.com/SimplySF/simply-plugins), where this doc is
duplicated as its 0077)
**Date:** 2026-12-04

> Doc numbers in the text below (0006, 0031, 0047) are the `simply-plugins` repo's.

## Problem

`sf data export bulk` and `sf data import bulk` move CSV data in and out of an org, but they always
use Bulk API v2, which takes no batch size: Salesforce decides how to chunk the file. That leaves no
way out for the loads that fail most often:

- **Triggers and flows that hit governor limits.** Automation on the target object runs once per
  transaction, and a load gives it up to 200 records per transaction. If 200 records' worth of
  automation exceeds the CPU or SOQL limit, the only fix is fewer records per transaction, which
  neither command offers.
- **Row-lock contention.** Bulk API v2 always processes in parallel. Child records that share a
  parent (contacts on one account, say) fight over the parent's lock and fail with
  `UNABLE_TO_LOCK_ROW`. Bulk API v1's serial mode is the standard fix, and v2 doesn't have it.
- **Batches that time out.** A Bulk batch has a 10-minute processing limit. Heavy automation can
  exceed it with a large batch, and v2 gives no way to make batches smaller.
- **Operations beyond insert.** `sf data import bulk` only inserts. Update, upsert, and delete are
  separate commands (`sf data update bulk`, `sf data upsert bulk`, `sf data delete bulk`), each with
  the same Bulk API v2 limitation.

Today the workaround is Data Loader (a desktop app, awkward in CI) or splitting files by hand.

## Decision

Add two commands to `simply-data`, `simply data export` and `simply data import`, that mirror
`sf data export bulk` and `sf data import bulk` (CSV, one object) but let the user choose the API and,
where the API allows, the batch size and concurrency. `import` also takes `--operation` (`insert`,
`update`, `upsert`, `delete`, `hard-delete`), so one command covers what `sf` splits across four.

The engine lives in `@simplysf/simply-data-core`, as `exportRecords` and `importRecords`, so the MCP
server (0047) and other callers can reuse it. The commands stay thin: flag parsing, the budget check,
progress, and output.

## Behavior

### `simply data import`

```sh
# Automation on Contact can't handle 200 records at a time: 50 per transaction over REST.
sf simply data import --sobject Contact --file contacts.csv --api rest --batch-size 50

# Lock errors on a parent: Bulk API v1, serial, smaller batches.
sf simply data import --sobject Contact --file contacts.csv --api bulk --serial --batch-size 2000

# Upsert by external ID, with the same defaults as sf data import bulk.
sf simply data import --sobject Account --file accounts.csv --operation upsert --external-id Legacy_Id__c
```

| Flag                 | Default    | Notes                                                                                                                                            |
| -------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `-o, --target-org`   | (config)   | Standard. `--api-version` too.                                                                                                                   |
| `-s, --sobject`      | (required) | API name of the object.                                                                                                                          |
| `-f, --file`         | (required) | The CSV to load. Header row = field API names, as with `sf data import bulk`. Relationship columns like `Account.External__c` work on every API. |
| `--operation`        | `insert`   | `insert`, `update`, `upsert`, `delete`, `hard-delete`. `update`/`delete`/`hard-delete` need an `Id` column.                                      |
| `--external-id`      | —          | Required with `upsert`, rejected otherwise.                                                                                                      |
| `--api`              | `bulk2`    | `rest` (sObject Collections), `bulk` (Bulk API v1), `bulk2` (Bulk API v2). The default matches `sf data import bulk`.                            |
| `--batch-size`       | per API    | `rest`: 1–200 (default 200). `bulk`: 1–10,000 (default 10,000). `bulk2`: rejected, since Salesforce chunks the data itself.                      |
| `--serial`           | off        | `bulk` only: run the job's batches one at a time (`concurrencyMode: Serial`). Rejected for `rest` and `bulk2`.                                   |
| `--column-delimiter` | `COMMA`    | `BACKQUOTE`, `CARET`, `COMMA`, `PIPE`, `SEMICOLON`, `TAB`, as in `sf`. Applies to reading the input file.                                        |
| `-w, --wait`         | 30         | Minutes to wait for a Bulk job before giving up. The job keeps running in the org, and its ID is printed.                                        |
| `--max-api-usage`    | 20         | The shared `simply-data` budget flag (0006). See "API budget" below.                                                                             |
| `--results-dir`      | `.`        | Where the result CSVs go.                                                                                                                        |

What to choose, as the command's help text will put it:

| Symptom                                        | Use                                       | Why                                                                                                                                            |
| ---------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU, SOQL, or DML limit errors from automation | `--api rest --batch-size N` (N below 200) | Each REST request is one transaction, so automation sees N records. **Bulk APIs always hand triggers chunks of 200, whatever the batch size.** |
| `UNABLE_TO_LOCK_ROW`                           | `--api bulk --serial`                     | Batches run one after another, so they don't compete for the same parent's lock.                                                               |
| Batch exceeds the 10-minute processing limit   | `--api bulk --batch-size N`               | Smaller batches each finish within the limit.                                                                                                  |
| Nothing is failing, large file                 | `--api bulk2` (the default)               | Fewest requests and no tuning.                                                                                                                 |

The REST row is the main reason the command exists: lowering the per-transaction count below 200 is
only possible over REST. Salesforce runs automation for a Bulk batch in chunks of 200 records, each
its own transaction with fresh governor limits, whatever the batch size
([Apex triggers](https://developer.salesforce.com/docs/platform/apex-dev/references/apex-dev/apex-triggers.html)).
This needs to be stated plainly in the help, because "smaller Bulk batch" is the fix most people reach
for first, and it doesn't do that. A smaller Bulk batch can still help one case: static variables
carry over between the chunks of one batch, so automation that builds up state in statics sees less
of it.

**Output.** Two CSVs in `--results-dir`, written as results arrive (not buffered):

- `<sobject>-<operation>-<timestamp>-success.csv`: the input columns plus `sf__Id` and `sf__Created`.
- `<sobject>-<operation>-<timestamp>-error.csv`: the input columns plus `sf__Error`.

The column names match what Bulk API result files use, so files from `sf` and from this command are
interchangeable, and the error CSV can be fixed and fed straight back in as `--file`.

What lands in the error file when more than one record fails at once depends on the API:

| API     | A whole request or batch fails                                    | The wait runs out                                                                                                                                |
| ------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `rest`  | Each of its records, with the request's error; the import goes on | n/a (synchronous)                                                                                                                                |
| `bulk`  | Each of its records, with the batch's error; the import goes on   | Each record of an unfinished batch, saying so and naming the job and batch, which may still finish in the org                                    |
| `bulk2` | The job's unprocessed records, saying so                          | **The command fails**, naming the job and pointing to `sf data bulk results --job-id`, since a v2 job's results can't be read before it finishes |

Bulk API 2.0 returns results unordered and carries each row's columns itself, so its result files
hold the rows as the API returns them: for the deletes, only `Id`. REST and Bulk API v1 results keep
every input column, in input order.

The input's line endings are detected, so `import` has no `--line-ending` flag. Blank cells are
ignored on every API (REST leaves them out of the request, as the Bulk APIs do), so a blank can't
clear a field.

> **Changed in `simply-data-core` 2.0.0:** REST is now sent blank cells, so they can clear fields. See
> [0085](0085-typed-records.md).

JSON output (`--json`): `{ jobIds, api, operation, processed, successCount, errorCount, successFile, errorFile }`.

**Exit code.** If any record failed, the command exits with code 1 after writing both files, so a CI
step fails on a partial load, as it does with `sf data import bulk`. `sf` gets there by throwing an
error carrying only the job ID and state. This command instead sets the exit code and returns its
normal result, so the `--json` envelope has `status: 1` and still carries the counts and file paths.
A Bulk API 2.0 job that doesn't finish within `--wait` is still an error, since there are no results
to write.

**Validation, before anything is sent:** the incompatible combinations in the flag table
(`--batch-size` with `bulk2`, `--serial` without `bulk`, `--external-id` without `upsert`,
`hard-delete` with `rest`, which has no hard delete), a missing `Id` column for
`update`/`delete`/`hard-delete`, and a missing external ID column for `upsert`.

### `simply data export`

```sh
sf simply data export --query "SELECT Id, Name FROM Account" --output-file accounts.csv --api rest
```

| Flag                                  | Default    | Notes                                                                                                          |
| ------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------- |
| `-o, --target-org`                    | (config)   | Standard. `--api-version` too.                                                                                 |
| `-q, --query` / `--query-file`        | —          | Exactly one is required, as with `sf`.                                                                         |
| `--output-file`                       | (required) |                                                                                                                |
| `--api`                               | `auto`     | `auto`: REST at or under 2,000 rows, otherwise Bulk API v2 (`queryRecords`'s rule). `rest`, `bulk2` force one. |
| `--all-rows`                          | off        | Include deleted and archived records.                                                                          |
| `--column-delimiter`, `--line-ending` | as `sf`    | Apply to the output file. `--line-ending` has no declared default; unset means the OS's (see below).           |
| `-w, --wait`                          | 30         | Bulk only.                                                                                                     |

Forcing `rest` is for queries Bulk API v2 can't run (aggregate functions, `OFFSET`), and for small
queries where a Bulk job's fixed latency dominates. `auto` and `rest` both make a `COUNT()` request
first (they go through `simply-core`'s `queryRecords`); forcing `bulk2` skips it. The CSV format
matches `sf data export bulk`: dotted relationship columns, and empty strings for nulls.

The header comes from the query's `SELECT` list, not from the first record: a REST record whose
`Owner` is null has no `Owner.Name` key at all, so the first record can't be trusted to name every
column. Names follow Salesforce's: an alias for an aliased expression, the field for `toLabel`,
`convertCurrency` and `FORMAT`, and `expr0`, `expr1`, … for other unaliased expressions. Values are
matched case-insensitively, since the API returns `Name` even when the query says `name`. Subqueries
and `TYPEOF` are rejected before any request, since they have no CSV form.

JSON output: `{ api, jobId?, recordCount, outputFile }`.

### API budget

`import` runs the 0006 budget check before sending anything, against an estimate it can make from the
row count (counted locally first, as `files upload` does):

| API     | Requests counted                                      |
| ------- | ----------------------------------------------------- |
| `rest`  | `ceil(rows / batchSize)`                              |
| `bulk`  | `ceil(rows / batchSize) + 2` (open and close the job) |
| `bulk2` | `3` (create, upload, close)                           |

Polling and result downloads aren't counted, since they depend on how long the org takes. The
description of `--max-api-usage` says so. `export` doesn't run the check: its cost isn't known until
the query runs, which is the same reason `sf` doesn't have one.

## Alternatives considered

- **Add `--batch-size` to a copy of `sf data import bulk`.** It isn't possible: Bulk API v2 has no
  batch size, which is why `sf` doesn't offer one. Any version of this feature has to involve another API.
- **Four commands, as `sf` has (`import`, `update`, `upsert`, `delete`).** All four share every flag
  except `--external-id`, and the API/batch-size guidance would have to be repeated in each. One
  command with `--operation` is easier to document and to find. `sf data import bulk` users still
  get the same defaults.
- **Default `--api` to `rest` or `bulk`.** The command should be a drop-in for `sf data import bulk`.
  A user switches API to fix a specific problem, and the symptom table points them to the right one.
- **`--batch-size` with Bulk API v1 alone as "the fix".** It's simpler, but it would mislead: Bulk APIs
  always give triggers 200-record chunks, so the most common failure (automation hitting governor
  limits) isn't fixed by any Bulk batch size. REST is required for that.
- **A `--concurrency` flag shared across APIs.** Only Bulk API v1 has a concurrency mode. REST requests
  run one at a time here (see Open questions), and Bulk API v2 is always parallel. A boolean `--serial`
  scoped to `bulk` says exactly what it does.
- **Bulk API v1 for export.** It adds nothing v2 doesn't do for a plain export, except PK chunking,
  which is out of scope.
- **The sObject Tree format (`sf data export/import tree`).** Decided against when scoping: the batch
  and API problems are in bulk CSV loads. The tree format could be a later doc.
- **Putting the engine in the command.** The MCP server (0047) and future CI commands would want the
  same import, and every other `simply-data` capability is already in `simply-data-core` (0031).

## Implementation plan

Two PRs, core first, per the repos' usual order. The plugin PR stays a draft until the core release
is on npm.

**`simply-plugins-core` / `simply-data-core`** (this doc is duplicated there as 0074). Done:

1. `src/csvFormat.ts`: `COLUMN_DELIMITERS` and `readCsvRecords`. `countCsvRows` takes the same
   delimiter option, so the budget's row count and the import read the file the same way.
2. `src/importTypes.ts`: `IMPORT_APIS`, `IMPORT_OPERATIONS`, `MAX_BATCH_SIZE`, and the option and
   result types (`{ record, success, id?, created?, error? }`).
3. `src/restImport.ts`: `connection.sobject(x).create/update/upsert/destroy` with `allOrNone: false`,
   one request per batch, one at a time. `toRestRecord` nests dotted relationship columns
   (`Account.External__c` → `{ Account: { External__c: … } }`), leaves out blank cells as the Bulk APIs
   ignore them, and sends an `id` column in any case as `Id`. Clearing a field to null is out of scope;
   Bulk's `#N/A` convention could be added.
4. `src/bulkV1Import.ts`: one job (`extIdField`, `concurrencyMode`), one `createBatch()` per `batchSize`
   records, submitted as they fill and polled against one shared deadline. Results come back by
   position, so each batch's rows are held until its results arrive: the one place the import isn't
   constant-memory. The job is closed in a `finally`.
5. `src/bulkV2Import.ts`: the job is driven step by step (`open`, `uploadData`, `close`, `poll`,
   `getAllResults`) rather than through `loadAndWaitForResults`, so its ID is known for every error.
   Rows are re-serialized as comma-delimited CSV, whatever the input used, and streamed up.
6. `src/importRecords.ts`: `validateImportOptions`, `validateImportColumns` (run on the first row,
   before any request), `estimateImportRequests`, and `importRecords`, which dispatches by API.
7. `src/exportRecords.ts`: `selectColumns`, and `exportRecords` over `queryRecords` or
   `streamBulkQuery`, written with `csv-stringify` (now a direct dependency), since `simply-core`'s CSV
   writers take no delimiter or line ending.
8. Exports, the exported-key test, the README, and the docs-site guide.

**`simply-plugins` / `simply-data`:**

1. `src/common/csvFormatFlags.ts`: `--column-delimiter` (both commands) and `--line-ending` (export).
   The OS default for `--line-ending` is applied at run time (`resolveLineEnding`), not as the flag's
   `default`: a declared default is evaluated where the README is generated, so a release cut on
   Windows would document `[default: CRLF]` for everyone.
2. `src/commands/simply/data/import.ts` and `export.ts`, with `messages/simply.data.import.md` and `.export.md`.
   The import description includes the symptom table above.
3. Bump the `@simplysf/simply-data-core` range and add the `minimumReleaseAgeExclude` entry.
4. `pnpm run build` (command snapshot), `pnpm run readme`, and `packages/simply`'s README and snapshot,
   since `simply-data` is bundled. Then `pnpm --filter site run sync`.
5. Add this doc to the index, and set its status when the work lands.

## Testing

**Core unit tests** (plain-object `Connection` stubs, as the existing data-core tests use; done):

- REST: 450 records with `batchSize: 200` → 3 requests of 200, 200, and 50. Per-record errors in a
  partial save land on the right input rows. A request that fails outright fails its batch and the
  import goes on. The operations map to their calls, and `toRestRecord` nests and drops as described.
- Bulk v1: the batch count follows `batchSize`; `serial` sets `concurrencyMode: 'Serial'`; deletes send
  only `Id`; a failed batch's records all come back as errors and the job is still closed; a timed-out
  batch names the job and batch; batches share one deadline.
- Bulk v2: the uploaded CSV, and successful, failed, and unprocessed results; a job that doesn't finish
  throws `BulkJobIncompleteError` naming it.
- Every rejected option combination, and missing `Id` or external ID columns, throw before any request.
- Export: `selectColumns` naming and rejections; a null parent keeps its column; case-insensitive
  matching; delimiter and line ending; `bulk2` skips the `COUNT()`.

**Plugin unit tests:** flags pass through to `importRecords` correctly, the result files are named and
written, exit code 1 on any failure, the budget estimate for each API, and the JSON shape.

**NUTs** (scratch org): round trip export → import for each API and each operation on `Account`,
including an upsert on an external ID and a `--api rest --batch-size 1` run that shows one transaction
per record (a test trigger that records the size of `Trigger.new`).

## Open questions

- **Parallel REST requests.** REST batches run one at a time in this design, the safe default for the
  lock problems this command exists to solve. A `--max-parallel-jobs` (as `files upload` has) could
  come later if someone needs REST throughput. Decide based on use.
- **Export page size.** Neither `queryRecords` nor `streamBulkQuery` takes a page size today. Leave it
  out unless someone needs it.
- **JSON output format for export** (`sf data export bulk --result-format json`). Left out to keep one
  format. It's cheap to add later.
- **`allOrNone` for REST.** Off, matching Bulk's partial-success behavior. A flag could expose it.
- **Very large files on Bulk API 2.0.** The whole file goes up as one job's data, and Salesforce caps
  one upload at 150 MB. `sf data import bulk` has the same ceiling. Splitting into several jobs is
  possible if someone hits it; until then the API's error names the problem.
