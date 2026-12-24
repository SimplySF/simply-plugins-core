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
the other without converting anything. `queryRecords`, `exportRecords`, and `importRecords` keep their
behavior and stay the functions for CSV. Everything is additive, so it ships in 1.x minor releases.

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

**The input format sets the rules, not the API that ends up running.** CSV input follows the Bulk API's
rules, and JSON input follows REST's, on every API. Under `auto` the caller doesn't choose the API, so
the same records have to mean the same thing on either. It also matches how people already use
Salesforce's own APIs: `#N/A` in a CSV, and `null` in JSON. Where a case below isn't covered, that is the
tie-breaker.

```ts
writeRecords(connection, records, { input: 'json', sobject: 'Account', operation: 'update' });
writeRecords(connection, readCsvRecords('./accounts.csv'), { input: 'csv', sobject: 'Account', operation: 'update' });
```

`input` is required. A CSV row and a JSON record whose values are all text are the same JavaScript object,
so the format can't be detected. A default of `json` would be dangerous: a CSV with blank cells, passed
without the option, would clear every blank field.

| Value                       | `input: 'json'` (REST rules)                                          | `input: 'csv'` (Bulk rules)     |
| --------------------------- | --------------------------------------------------------------------- | ------------------------------- |
| `null`                      | Clear the field                                                       | Not a CSV value; type error     |
| `'#N/A'`                    | The literal text. Over Bulk the record fails, since Bulk would clear. | Clear the field                 |
| `''`                        | Clear the field                                                       | Leave the field alone           |
| `undefined`, or key absent  | Leave the field alone                                                 | Leave the field alone           |
| `boolean`, `number`, `Date` | Sent as that value, `Date` as an ISO datetime                         | Not a CSV value; type error     |
| Parent by external ID       | `Account: { External__c }`, or the dotted key                         | An `Account.External__c` column |

What each API is sent to get there:

| Meaning               | REST                | Bulk API v1 and 2.0             |
| --------------------- | ------------------- | ------------------------------- |
| Clear the field       | `null`              | `#N/A`                          |
| Leave the field alone | The key is left out | A blank cell, or no such column |
| `false`               | `false`             | `false`                         |

- **What the APIs do themselves.** REST clears a field sent `null`, and a text field sent `''`. The Bulk
  APIs ignore a blank cell and clear on `#N/A`. REST has no `#N/A` convention, so it takes that as text.
  REST is expected to reject `''` for a number, date, or checkbox; `writeRecords` sends `null` for `''`
  instead, so JSON input behaves the same for every field type and on every API.
- **Values with no meaning in JSON input** (`NaN`, infinity, arrays, other objects) fail that record before
  it is sent, naming the field. The other records go on. For a date-only field, pass `'YYYY-MM-DD'`
  rather than a `Date`.
- **`api`** defaults to `auto`: REST up to 2,000 rows, then Bulk API 2.0. At most that many rows are
  buffered to decide. `hard-delete` always uses Bulk.
- **Columns** follow `importRecords`: the union of the buffered rows, and `UnexpectedColumnError` for one
  that first appears later. A `fields` option names them up front instead.
- **Each result** has `index`, the caller's own `record`, and `errors: { code, message, fields }[]`, on
  every API.
- **Memory.** Matching Bulk API 2.0 results back to the input means holding the input until the job
  ends. `matchInput: false` turns that off for very large loads.

## Alternatives considered

- **One set of value rules for all input to `writeRecords`.** An earlier draft cleared the field for both
  `null` and `''`. A CSV with blank cells would then have erased data.
- **Let the API that runs set the rules.** Under `auto`, the row count would decide whether `''` clears a
  field.
- **Detect CSV input from where it came from**, by marking what `readCsvRecords` returns. The mark is lost
  as soon as the caller maps the rows through a generator, and the rules would change silently.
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
   type; what REST does with `''` for each type and with the text `#N/A`; which text REST accepts for
   numbers and checkboxes, since CSV input sent over REST is all text; and that Bulk results echo the input
   columns unchanged (`matchInput` depends on it).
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
- Every value in the write table, for both input formats on all three APIs, checked against the request
  body sent. The same records give the same outcome whichever API `auto` picks.
- Records from `queryTyped` pass through `writeRecords` unchanged, as `input: 'json'`.
- Bulk API 2.0 results map to the right `index` when they arrive out of order, and with duplicate rows.
- A REST page isn't requested until the caller has read the one before it.
- NUT against a scratch org: read, edit, write, and read back, on each API.

## Open questions

- **Names.** `queryTyped` and `writeRecords` are suggestions.
- **Very large numbers.** JavaScript loses precision above about 16 digits. This accepts that, as
  `connection.query()` does.
- **`#N/A` in `importRecords`.** It takes CSV rows, but over REST it sends `#N/A` as text instead of
  clearing the field, unlike the Bulk APIs. By the rule above that is a bug, and fixing it separately is
  recommended.
