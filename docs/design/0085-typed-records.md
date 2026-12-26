# 0085 — Typed records across REST and Bulk: `queryTyped` and `importRecords`

**Status:** Implemented ([#373](https://github.com/SimplySF/simply-plugins-core/pull/373), [#374](https://github.com/SimplySF/simply-plugins-core/pull/374),
[#377](https://github.com/SimplySF/simply-plugins-core/pull/377), [#380](https://github.com/SimplySF/simply-plugins-core/pull/380), and in `simply-plugins`
[#214](https://github.com/SimplySF/simply-plugins/pull/214), [#222](https://github.com/SimplySF/simply-plugins/pull/222), [#224](https://github.com/SimplySF/simply-plugins/pull/224)).
The scratch org checks in step 1 are still to do.
**Package:** `packages/simply-core` (`queryTyped`), `packages/simply-data-core` (`importRecords`)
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

- **Reading:** add `queryTyped` to `simply-core`. It returns JavaScript values, the same on every API. This
  is additive, so it ships in 1.x. `queryRecords` and `exportRecords` stay the functions for CSV.
- **Writing:** extend `importRecords` in `simply-data-core` to take JavaScript values as well as CSV text.
  The caller already has to choose `api`, and that choice now decides how `null`, `#N/A`, and blanks are
  handled, matching the Salesforce API of that name.

**The write side is a breaking change, so it ships as `simply-data-core` 2.0.0.** Over REST, a blank value is
now sent to Salesforce instead of being skipped. An existing REST load of a CSV with blank cells would start
clearing fields.

## Behavior

### `queryTyped<T>(connection, soql, options?)`

An async generator of `T`.

| Salesforce type                                  | JavaScript value                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Checkbox                                         | `boolean`                                                                                            |
| Number, currency, percent                        | `number`                                                                                             |
| Date                                             | `'2024-01-31'`                                                                                       |
| Datetime                                         | ISO text in UTC, `'2024-01-31T09:30:00.000Z'`                                                        |
| Text, ID, picklist, multi-select picklist, time  | `string`                                                                                             |
| `anyType`, such as a history record's `NewValue` | Not the same on every API: REST's own value, or text from Bulk API 2.0                               |
| Null                                             | `null`, never `''`                                                                                   |
| Parent field, `Owner.Name`                       | Nested, `Owner: { Name }`. `Owner` is `null` when every selected parent field is null, on every API. |

- REST results already carry JSON types, so only datetimes and parents are normalized, and `attributes` is
  removed. A value that looks like a datetime is checked against the field's type, so a text field holding
  the same characters is left alone.
- Bulk results are text, so each selected field's type comes from a describe call, cached per connection: one
  extra request per object in the query. A lookup to several objects, such as `Owner`, uses the `Name`
  object's fields, as SOQL does.
- Results are streamed on every API. REST pages are fetched one at a time, as the caller reaches them, and
  Bulk results are parsed as they download, so memory doesn't grow with the result. This shares the page
  iterator `queryRecords` uses.
- `T` is a compile-time claim by the caller, not a run-time check.
- `api` is `auto` (default), `rest`, or `bulk2`. Queries Bulk API 2.0 can't run (aggregates, `GROUP BY`,
  `OFFSET`, `TYPEOF`, child subqueries) use REST under `auto`, and fail before any request under `bulk2`.
- Compound fields, `base64` fields, and items whose type can't be looked up, such as `DISTANCE()`, also use REST
  under `auto`. Under `bulk2` they fail before a job is created. `toLabel()` and `FORMAT()` give text, and
  `convertCurrency()` a number.

### `importRecords(connection, source, options)`

**Added in 2.1.0:** `source` can be the path of a CSV file, read as `readCsvRecords` reads it, with a
`columnDelimiter` option. It pairs with `exportRecords`, which writes a file. `readCsvRecords` stays
exported for filtering or changing rows first. `columnDelimiter` without a path is rejected, since it
would do nothing. `readCsvRecords` moved to `simply-core`, next to the CSV writers, since it reads any
CSV. `simply-data-core` still exports it.

Otherwise `source` is the records: any iterable or async iterable of records, so an array, a generator,
`queryTyped`, and `readCsvRecords` all work. Before 2.0.0 it had to be async, and its values had to be
text.

```ts
importRecords(connection, records, {
  sobject: 'Account',
  operation: 'update',
  api: 'rest', // or 'bulk' or 'bulk2'; required, as today
});
```

| Value                                  | `rest`                                                              | `bulk` and `bulk2`                            |
| -------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------- |
| `null`                                 | Clears the field                                                    | Clears the field (sent as `#N/A`)             |
| `'#N/A'`                               | Sent as text                                                        | Clears the field                              |
| `''`                                   | **Changed:** sent as `''`, and Salesforce decides                   | Leaves the field alone                        |
| `undefined`, or key absent             | Leaves the field alone                                              | Leaves the field alone                        |
| `boolean`, `number`                    | Sent as that value                                                  | Sent as text; `false` is sent, not left blank |
| `Date`                                 | ISO datetime. For a date-only field, pass `'YYYY-MM-DD'`.           | The same                                      |
| Parent by external ID                  | `Account: { External__c }`, or the dotted key `Account.External__c` | The same                                      |
| `NaN`, infinity, arrays, other objects | Fails that record before it is sent, naming the field               | The same                                      |

- **Blanks over REST** go through unchanged, with no rule of our own per field type. REST is reported to clear a
  text field sent `''`. What it does for numbers, dates, checkboxes, and lookups is confirmed in step 1. If it
  rejects a blank, that record fails with Salesforce's error.
- **To leave a field alone over REST,** leave out its key. From a CSV, that means removing the column, or using
  a Bulk API.
- **`NaN` and infinity** are rejected because JSON turns them into `null`, which would clear the field.
- **A null parent object** (`Account: null`) is sent as a field called `Account`, which Salesforce rejects, since
  nothing shows whether a key is a parent or a field. To clear a lookup, use `Account: { External__c: null }` or
  the lookup field itself.
- **`attributes`**, which `connection.query()` puts on records, is left out.
- **Parents read for display** shouldn't be passed back. `Owner: { Name }` in a write means "find the owner by
  this field", so pick out the fields to write, as with Salesforce's own APIs.
- **Deletes** send only `Id`, so none of this applies to them.
- **`toRestRecord`**, which is exported, changes in the same way: it keeps blanks and drops only `undefined`.

**Results** keep their shape, with additions:

- `error` stays one line of text. `errors: { code, message, fields }[]` is added next to it, on failures only.
- `record` is the caller's own record over `rest` and `bulk`. Over `bulk2` it is Salesforce's text copy of the
  row, as today, because results arrive out of order.
- `matchInput: true` makes `bulk2` return the caller's own record too. It is off by default because it holds
  the whole input in memory until the job ends. Rows are matched by their content, and one that Salesforce returns with
  different text keeps Salesforce's copy.

### `simply data import` in `simply-plugins`

The command passes CSV rows straight to `importRecords`, so moving it to 2.0.0 changes `--api rest` in the same
way: blank cells are sent, and can clear fields. The default, `--api bulk2`, and `--api bulk` don't change.

- It ships as a major version of `simply-data`, with the change called out in the changelog.
- The command description, which says "Blank cells are ignored, so they can't clear a field", is rewritten to
  give the rule per API. So are the README and design doc 0077 in that repository.
- Until then its `^1.0.1` dependency range keeps it on 1.x, so nothing changes for its users by accident.

## Alternatives considered

- **A separate write function, `writeRecords`.** Its name suggests writing to disk, and with `api` required it
  would do the same job as `importRecords`.
- **Choosing the write API automatically by row count.** The row count would then decide whether `#N/A` or a
  blank clears a field. Requiring `api` keeps that visible at the call.
- **A `nullValues` list, or an `input: 'csv' | 'json'` option.** Both add a setting to learn, when the chosen API
  already has a rule that Salesforce developers know.
- **Keep skipping blanks over REST.** It avoids the breaking change, but `importRecords` would differ from the
  REST API it is named after.
- **A `typed: true` option on `queryRecords`.** One function would have two return shapes and two
  meanings for `''`, and callers would have to know to ask for the safe one.
- **Export converters only, such as `toBoolean`.** Callers would still need each field's type, and to know
  which API ran.
- **Guess types from the text.** Postal code `01234` becomes a number, and the text `true` a boolean.
- **Types from the query endpoint's `columns=true` parameter.** `sf data query` does this in one request,
  but it isn't known to be documented for that endpoint, and describe separates date from datetime.
- **Return `Date` objects.** A date-only value shifts across time zones.

## Implementation plan

1. Confirm in a scratch org: how Bulk API 2.0 writes numbers and datetimes; that `#N/A` clears each field
   type; what REST does with the text `#N/A`, and with `''` for each field type, for a parent's external ID,
   and for `Id` on an insert; which text REST accepts for numbers and checkboxes, since CSV rows sent over
   REST are all text; and that Bulk results echo the input columns unchanged (`matchInput` depends on it).
2. `simply-core`: add the field type lookup, the Bulk value decoder, and `queryTyped`. `selectColumns` stays in
   `simply-data-core`: `queryTyped` needs each selected item's field and function, not only its column name.
3. `simply-data-core` 2.0.0: add the REST and Bulk value encoders, structured errors, `matchInput`, and the
   wider input to `importRecords`.
4. READMEs and docs-site guides: lead reading with `queryTyped`, give the write table above, and add a 2.0.0
   upgrade note about blanks over REST. Correct design doc 0074, which says blanks are ignored on every API.
5. `simply-plugins`: move `simply data import` to 2.0.0 as described above. Separately, move `sobject
deduplicate` to `queryTyped`. It compares keys from two queries that can run on different APIs, so number
   and datetime keys may not match today. Then `permissions analyze`, and `sobject history query` with
   `simply-sobject-core`: `recordMatchesClientFilters` takes any value and compares it as text or as a number, since
   `OldValue` and `NewValue` are `anyType`.

## Testing

- The same rows through REST and Bulk give deeply equal `queryTyped` output, for every type in the table,
  including null parents.
- Every value in the write table, on all three APIs, checked against the request body sent.
- A CSV row with a blank cell sends `''` over REST, and a blank cell over both Bulk APIs.
- A record's own fields from `queryTyped` pass through `importRecords` unchanged on each API.
- Existing `CsvRecord` callers still compile.
- With `matchInput`, Bulk API 2.0 results map to the right record when they arrive out of order, and with
  duplicate rows.
- A REST page isn't requested until the caller has read the one before it.
- NUT against a scratch org: read, edit, write, and read back, on each API.

## Open questions

- **Name.** `queryTyped` is a suggestion.
- **Very large numbers.** JavaScript loses precision above about 16 digits. This accepts that, as
  `connection.query()` does.
