# 0085 — Typed records across REST and Bulk: `queryTyped` and `writeRecords`

**Status:** Draft
**Package:** `packages/simply-core` (`queryTyped`), `packages/simply-data-core` (`writeRecords`)
**Date:** 2026-12-24

## Problem

Developers increasingly call `simply-core` and `simply-data-core` directly to read and write records.
Both packages deal in CSV strings, so each caller has to convert values, and the right conversion
depends on which API ran:

- **Reading.** `queryRecords` picks REST or Bulk by row count and returns strings either way, but the
  two APIs write the same value differently: `'100'` and `'100.0'`, `'12345678'` and
  `'1.2345678E7'`, `+0000` and `Z`. Results can change when an object grows past 2,000 rows. Null and
  empty are both `''`. `chunkedInQuery`, in the same package, returns JSON types and nested parents.
- **Writing.** `importRecords` takes only strings, and nothing checks that at run time. Passed `false`
  or `null`, Bulk API 2.0 sends a blank cell and leaves the field unchanged, while REST sets it. No
  single value clears a field on every API: REST needs `null`, and the Bulk APIs need `#N/A`.
- **Results.** Bulk API 2.0 returns results out of order, as rows of strings, so a caller can't easily
  match a failure to its own object. Errors are one string, so testing for `UNABLE_TO_LOCK_ROW` means
  parsing text.

## Decision

Add `queryTyped` to `simply-core` and `writeRecords` to `simply-data-core`. They take and return
JavaScript values, and behave the same on every API. A record read with one can be edited and passed to
the other without converting its values. `queryRecords`, `exportRecords`, and `importRecords` stay the
functions for CSV, and `importRecords` gains the `nullValues` option below. Everything is additive, so it
ships in 1.x minor releases.

## Behavior

### `queryTyped<T>(connection, soql, options?)`

An async generator of `T`.

| Salesforce type                                 | JavaScript value                                                                                     |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Checkbox                                        | `boolean`                                                                                            |
| Number, currency, percent                       | `number`                                                                                             |
| Date                                            | `'2024-01-31'`                                                                                       |
| Datetime                                        | ISO text in UTC, `'2024-01-31T09:30:00.000Z'`                                                        |
| Text, ID, picklist, multi-select picklist, time | `string`                                                                                             |
| Null                                            | `null`, never `''`                                                                                   |
| Parent field, `Owner.Name`                      | Nested, `Owner: { Name }`. `Owner` is `null` when every selected parent field is null, on every API. |

- REST results already carry JSON types, so only datetimes and parents are normalized. Bulk results are
  text, so each selected field's type comes from a describe call, cached per connection: one extra
  request per object in the query.
- Results are streamed on every API. REST pages are fetched one at a time, as the caller reaches them, and
  Bulk results are parsed as they download, so memory doesn't grow with the result. This shares the page
  iterator `queryRecords` uses.
- `T` is a compile-time claim by the caller, not a run-time check.
- `api` is `auto` (default), `rest`, or `bulk2`. Queries Bulk API 2.0 can't run (aggregates, `GROUP BY`,
  `OFFSET`, `TYPEOF`, child subqueries) use REST under `auto`, and fail before any request under `bulk2`.

### `writeRecords(connection, records, options)`

`records` is any iterable or async iterable, so an array, a generator, `queryTyped`, and `readCsvRecords` all
work. Values can be text or JavaScript values, mixed freely.

**The caller says which values clear a field**, with `nullValues`. It is required, so the handling is always
visible at the call, without the caller having to say how the records were provided. The same values clear a
field whichever API runs, since under `auto` the caller doesn't choose one.

```ts
const target = { sobject: 'Account', operation: 'update' };

writeRecords(connection, records, { ...target, nullValues: [null] }); // REST's convention
writeRecords(connection, records, { ...target, nullValues: ['#N/A'] }); // a Bulk CSV's convention
writeRecords(connection, records, { ...target, nullValues: [null, '#N/A', ''] }); // blanks clear it too
writeRecords(connection, records, { ...target, nullValues: [] }); // nothing clears a field
```

| Value                                  | What happens                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------- |
| Listed in `nullValues`                 | Clears the field                                                                |
| `null`, when not listed                | Fails that record, naming the field (see Open questions)                        |
| `''`, when not listed                  | Leaves the field alone                                                          |
| `undefined`, or key absent             | Leaves the field alone                                                          |
| `'#N/A'`, when not listed              | Is text. Over Bulk that record fails, since Bulk would clear the field.         |
| Any other text                         | Sent as it is                                                                   |
| `boolean`, `number`                    | Sent as that value; `false` is always sent                                      |
| `Date`                                 | Sent as an ISO datetime. For a date-only field, pass `'YYYY-MM-DD'`.            |
| Parent by external ID                  | `Account: { External__c }`, or the dotted key `Account.External__c`             |
| `NaN`, infinity, arrays, other objects | Fails that record before it is sent, naming the field. The other records go on. |

- **Matching** is exact: no trimming, and case matters.
- **Leaving `nullValues` out** is a compile error in TypeScript, and in JavaScript throws
  `MissingNullValuesError` before any request. `delete` and `hard-delete` don't take it, since they send only
  `Id`.
- **An unlisted `''`** leaves the field alone, as a blank cell does in a Bulk CSV. REST clears a text field
  sent `''`; a caller who wants that lists it.
- **Parents read for display** shouldn't be passed back. `Owner: { Name }` in a write means "find the owner by
  this field", so pick out the fields to write, as with Salesforce's own APIs.

What each API is sent:

| Meaning               | REST                | Bulk API v1 and 2.0             |
| --------------------- | ------------------- | ------------------------------- |
| Clear the field       | `null`              | `#N/A`                          |
| Leave the field alone | The key is left out | A blank cell, or no such column |
| `false`               | `false`             | `false`                         |

- **`api`** defaults to `auto`: REST up to `bulkThreshold` rows, then Bulk API 2.0. `hard-delete` always uses
  Bulk.
- **`bulkThreshold`** defaults to 2,000, as in `queryRecords`. That many rows are held in memory to decide,
  so raising it uses more memory, and more REST requests: one per 200 rows. `0` always uses Bulk. It has no
  effect when `api` names an API.
- **Columns** for Bulk API 2.0 follow `importRecords`: every column in the first 2,000 rows, or the first
  `bulkThreshold` if that is more, and `UnexpectedColumnError` for one that first appears later. A `fields` option names them up front instead.
- **Results** are yielded one at a time, as `importRecords` does. REST and Bulk API v1 results arrive as each
  batch finishes, and Bulk API 2.0 results once the job ends. Each has `success`, `id`, `created`, `index`,
  the caller's own `record`, and `errors: { code, message, fields }[]`, which is empty on success.
- **Memory.** Matching Bulk API 2.0 results back to the input means holding the input until the job
  ends. `matchInput: false` turns that off for very large loads.

### `nullValues` on `importRecords`

`importRecords` gets the same option, but optional, since requiring it would break existing callers in 1.x.
The default is `['#N/A']`. Today it sends `#N/A` over REST as text, while the Bulk APIs clear the field, so
the default also fixes that difference. Blank cells are still left alone unless `''` is listed. This can
ship on its own, before `writeRecords`.

## Alternatives considered

- **A required `input: 'csv' | 'json'` option that selects Bulk or REST rules.** An earlier draft had this. It
  makes every caller label their data, though the format is only a proxy for which values mean null.
- **A default for `nullValues`, such as `[null, '#N/A']`.** Callers would have to look up how their values are
  handled. Requiring one short option costs little and makes it plain.
- **Let the API that runs set the rules.** Under `auto`, the row count would decide whether `''` clears a
  field.
- **A `typed: true` option on the existing functions.** One function would have two return shapes and two
  meanings for `''`, and callers would have to know to ask for the safe one.
- **Change the existing functions in 2.0.** It breaks CSV callers for no benefit to them. Treating `''` as
  "clear the field" in `importRecords` would make an existing CSV with blank cells erase data.
- **Export converters only, such as `toBoolean`.** Callers would still need each field's type, and to know
  which API ran.
- **Guess types from the text.** Postal code `01234` becomes a number, and the text `true` a boolean.
- **Types from the query endpoint's `columns=true` parameter.** `sf data query` does this in one request,
  but it isn't known to be documented for that endpoint, and describe separates date from datetime.
- **Return `Date` objects.** A date-only value shifts across time zones.

## Implementation plan

1. Confirm in a scratch org: how Bulk API 2.0 writes numbers and datetimes; that `#N/A` clears each field
   type; what REST does with the text `#N/A`; which text REST accepts for numbers and checkboxes, since CSV
   rows sent over REST are all text; and that Bulk results echo the input columns unchanged (`matchInput`
   depends on it).
2. `simply-core`: move `selectColumns` here from `simply-data-core`, which keeps exporting it. Add the
   field type lookup, the Bulk value decoder, and `queryTyped`.
3. `simply-data-core`: add the REST and Bulk value encoders, structured errors, and `writeRecords`.
4. READMEs and docs-site guides: lead with the typed functions, and describe the string ones as the CSV
   path.
5. `simply-plugins`: move `sobject deduplicate` to `queryTyped`. It compares keys from two queries that can
   run on different APIs, so number and datetime keys may not match today. Then `permissions analyze`,
   and `sobject history query` with `simply-sobject-core`.

## Testing

- The same rows through REST and Bulk give deeply equal `queryTyped` output, for every type in the table,
  including null parents.
- Every value in the write table, on all three APIs, checked against the request body sent, with several
  `nullValues` lists, including an empty one.
- A record's own fields from `queryTyped` pass through `writeRecords` unchanged, with `nullValues: [null]`.
- `auto` picks REST at `bulkThreshold` rows and Bulk at one more, and `0` always picks Bulk.
- Bulk API 2.0 results map to the right `index` when they arrive out of order, and with duplicate rows.
- A REST page isn't requested until the caller has read the one before it.
- NUT against a scratch org: read, edit, write, and read back, on each API.

## Open questions

- **An unlisted `null` in `writeRecords`.** The table fails that record, so the list is the whole rule and
  nothing is skipped or cleared silently. The alternative is that `null` always clears, listed or not.
- **Names.** `queryTyped` and `writeRecords` are suggestions.
- **Very large numbers.** JavaScript loses precision above about 16 digits. This accepts that, as
  `connection.query()` does.
