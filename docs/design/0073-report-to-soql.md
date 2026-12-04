# 0073 — `simply analytics report soql`: converting a Salesforce report into SOQL

**Status:** Implemented (core); the `simply-analytics` plugin follows the first `simply-analytics-core` release
**Package:** new `packages/simply-analytics-core` (library, in `simply-plugins-core`); new
`packages/simply-analytics` (CLI, in `simply-plugins`, where this doc is duplicated as its 0076)
**Date:** 2026-12-04

## Problem

Reports are where admins and business users write down which records matter: "open pipeline this
fiscal quarter", "cases escalated in the last 30 days without a callback". Developers then need the
same records as SOQL, for a data load, an Apex selector, an integration, or `sf data export`.

Translating a report by hand is slow, and it goes wrong in predictable ways:

- **Column names are internal.** A report on a standard report type names its columns
  `OPPORTUNITY_NAME`, `ACCOUNT.INDUSTRY` or `FULL_NAME`, not `Name`, `Account.Industry` or
  `Owner.Name`.
- **Custom report types hide their joins.** A column such as `Account.Opportunities$Amount` only makes
  sense next to the report type's `join` tree, and the SOQL has to be written from the other end
  (`FROM Opportunity`, `Account.Name`).
- **Filters don't read like SOQL.** Report operators (`notContain`, `includes`), comma-separated
  values that mean `IN`, filter logic such as `1 AND (2 OR 3)`, relative date intervals
  (`INTERVAL_CURFY`), and cross filters ("Accounts with Opportunities") each need a different SOQL
  construct.
- **Some of a report has no SOQL equivalent at all,** such as bucket fields, formulas, or the "My
  team's accounts" scope. A hand translation silently drops them, so the query returns different
  records from the report and nobody notices.

## Decision

Add `sf simply analytics report soql`. It reads one report, either a `.report-meta.xml` file from the
project or a report in an org, and prints the equivalent SOQL query. It converts everything it can.
Anything it can't express in SOQL is listed as a warning, and `--strict` turns any warning into a
failure.

The conversion lives in a new library, `@simplysf/simply-analytics-core`. It reads both inputs into
one `ReportDefinition` model and converts that model with a pure function, `reportToSoql`. The
function resolves objects and fields through a `SchemaResolver`, backed by the project's metadata,
an org's describe calls, or both. The CLI, in the new `@simplysf/simply-analytics` plugin, only
handles flags, input loading and output.

The `simply analytics` topic leaves room for later report and dashboard commands, such as running a
report or listing a dashboard's source reports. `simply-report` can't be the name: it's already
`simply-plugins-core`'s shared HTML report scaffolding package.

## Behavior

### `sf simply analytics report soql`

| Flag                 | Meaning                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-f`, `--file`       | A `.report-meta.xml` file. Exactly one of `--file` and `--report` is required.                                                                                                                     |
| `-r`, `--report`     | A report in the org: its ID (`00O…`, 15 or 18 characters) or its full name, `<FolderDeveloperName>/<ReportDeveloperName>`. Needs `--target-org`.                                                   |
| `-o`, `--target-org` | The org to read the report from (with `--report`), or to resolve schema the project lacks (with `--file`). Its user is the running user for a "My" report. Defaults to the configured default org. |
| `--aggregate`        | For a summary or matrix report, produce a `GROUP BY` query with the report's summaries, instead of the detail query.                                                                               |
| `--strict`           | Exit 1 if anything couldn't be converted. Without it, the query is still printed and gaps are warnings.                                                                                            |
| `--output-file`      | Write the query to this file instead of standard output.                                                                                                                                           |
| `--api-version`      | API version for the org calls.                                                                                                                                                                     |
| `--json`             | The standard JSON envelope, with the result below.                                                                                                                                                 |

Output:

- **Standard output** gets the query, and nothing else, formatted one clause per line, so it can be
  piped to `sf data query --query "$(…)"` or saved as a `.soql` file.
- **Warnings** go to standard error, one per gap, naming the report element and what was left out.
- **SOQL has no comment syntax,** so warnings are never written into the query or into
  `--output-file`.

The `--json` result:

```ts
type ReportSoqlResult = {
  soql: string;
  object: string; // the FROM object
  mode: 'detail' | 'aggregate' | 'parent-child';
  warnings: Array<{ code: GapCode; element: string; message: string }>;
  notices: string[]; // values filled in, such as the running user's ID; never a gap
};
```

Errors, which exit 1 with or without `--strict`:

- **The report can't be found.** This covers a `--file` that doesn't exist, and an ID or full name
  with no report in the org. It also covers a report the Metadata API can't read, which is one in a
  personal folder. The message names the file, ID or full name it looked for. A report that can't be
  read is never converted from a guess.
- The report type can't be resolved: a custom report type that's in neither the project nor the
  org, or a standard report type with no mapping.
- The report is a joined report (`format` `MultiBlock`), which has no single-query equivalent.
- With `--aggregate`, the report is tabular, which has nothing to group by.

### Reading the report

**From a file (`--file`).** The XML is parsed into `ReportDefinition`. For a report on a custom
report type (its `reportType` ends in `__c`), the report type's `<name>.reportType-meta.xml` is
looked up in the project's package directories, from `sfdx-project.json`. Object and field metadata
(`objects/**`) supplies field types and relationship names. With `--target-org` as well, anything
the project doesn't contain is resolved from the org instead. The org is never required for a
report whose objects and report type are all in the project.

**From an org (`--report`).**

- A full name is read directly with the Metadata API's `readMetadata('Report', fullName)`.
- An ID is first turned into a full name: `SELECT DeveloperName, OwnerId FROM Report WHERE Id = …`
  gives the report, then its folder's `DeveloperName` comes from `Folder`.
- `readMetadata` returns the same shape as the source file, so both inputs share one parser.
- A custom report type is read the same way, with `readMetadata('ReportType', name)`.
- Field types and relationships come from `describeSObject`, cached per object for the run.

A report in a personal folder can't be read through the Metadata API. It's reported as not found,
with a hint to save it to a shared folder.

**The running user.** A "My" report (`scope` `user`, or `my` on Contacts & Accounts) shows the
records of whoever runs it, so the query uses the ID of `--target-org`'s user. With `--file`, that's
the given org or the default org, and without either, the scope is a gap. The query is then specific
to that user. Standard error says so, naming the user, for example: `OwnerId is the ID of
admin@example.com (005…), from the report's "user" scope. The query returns that user's records.`
This is a notice, not a gap, so `--strict` doesn't fail on it.

**The format of stored values,** as retrieved from a scratch org: booleans are `1` and `0`; dates
are `1/15/2026`, month first whatever the saving user's locale (checked with an `en_GB` user);
datetimes are in the saving user's time zone, so a date filter on a datetime field is stored as
that day's local midnight, `1/15/2026 12:00 AM`, and `2026-03-04T00:00:00Z` saved by a Pacific-time
user is stored as `3/3/2026 4:00 PM`; currency values have no
currency code; several values are comma-separated; and relative date values (`LAST_N_DAYS:30`,
`THIS_MONTH`) are stored as typed.

### Choosing the FROM object

| Report type                                                   | FROM, and how columns are written                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mapped standard type                                          | The type's object, from the curated table below. Columns come from the table's column map. A custom field column, `<Object>.<Field__c>`, maps to `<Field__c>` on the FROM object, or to `<Relationship>.<Field__c>` on a mapped parent.                                                              |
| Custom report type, every join inner ("A with B")             | The deepest object in the join chain, so that each row of the result is one report row. Columns on objects higher in the chain are reached through parent relationships: `Account.Opportunities$Amount` with `FROM Opportunity` is `Amount`, and `Account$Name` is `Account.Name`.                   |
| Custom report type with an outer join ("A with or without B") | The deepest object joined inner. Each object below the first outer join becomes a child subquery: `SELECT Name, (SELECT Amount FROM Opportunities) FROM Account`. Filters on those columns go into the subquery's `WHERE`. This is `parent-child` mode, and it can't be combined with `--aggregate`. |

A custom report type stores each join as a child relationship name (`Opportunities`). Querying from
the child needs the reverse direction, the child's lookup to the parent (`Opportunity.Account`).
That reverse is found in one of three places:

- **An org:** the parent's describe, whose `childRelationships` entry gives the child's lookup field,
  and that field's `relationshipName`.
- **The project:** the field on the child whose `referenceTo` is the parent and whose
  `relationshipName` matches the join.
- **For standard objects:** the curated table, when neither the org nor the project has it.

A column's field part can itself contain dots, such as `Account$Owner.Name`. That part is already a
SOQL relationship path and is appended as is.

**Standard report types in the first version:**

| Report type (`reportType`)          | FROM          | Scopes (`scope` → condition)                                                                                                  | Standard filters (`params`)                                                                                              |
| ----------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Opportunities (`Opportunity`)       | `Opportunity` | `user` → `OwnerId = <me>`; `organization` → none                                                                              | `open` (`all`, `open`, `closed`, `closedwon` → `IsClosed`/`IsWon`); `probability` (`>0`, `gtNN`, `ltNN` → `Probability`) |
| Accounts (`AccountList`)            | `Account`     | `user` → `OwnerId = <me>`; `organization` → none                                                                              | none                                                                                                                     |
| Contacts & Accounts (`ContactList`) | `Contact`     | `my` (My contacts) → `OwnerId = <me>`; `user` (My accounts) → `Account.OwnerId = <me>`; `organization` → none                 | none                                                                                                                     |
| Leads (`LeadList`)                  | `Lead`        | `user` → `OwnerId = <me>`; `allusers` → `Owner.Type = 'User'`; `queue` → `Owner.Type = 'Queue'`; `org`, `organization` → none | none                                                                                                                     |
| Cases (`CaseList`)                  | `Case`        | `user` → `OwnerId = <me>`; `useronly` → `Owner.Type = 'User'`; `queue` → `Owner.Type = 'Queue'`; `organization` → none        | `units` (the Age column's unit) → none                                                                                   |

Every type also stores `co=1`, which only says the report shows details, and is ignored. Any other
scope (`team`, `genericteam`, `scopingRule`) or standard filter value is a gap.

Each type has a curated column map in `simply-analytics-core`'s `src/standardReportTypes.ts`. It's
TypeScript rather than JSON so each column's SOQL field type is checked, but it's still only data: a
new type or column changes nothing else. The column names come from the Analytics API's report type
describe, confirmed by saving reports that use them and retrieving their metadata. Every mapped
field, scope condition and standard filter condition was run as a query against a scratch org. A
column with no mapping is a gap, not an error. The query is still produced without that column.

### Converting the report

| Report element                                                       | SOQL                                                                                                                                                                                             |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `columns`                                                            | `SELECT` fields, in report order, after the FROM object's `Id`, which is always first so the rows can be used for updates. A grouping field that isn't a column is added too.                    |
| `filter.criteriaItems`                                               | `WHERE` conditions, numbered from 1 in order.                                                                                                                                                    |
| `filter.booleanFilter`                                               | The filter logic, with each number replaced by its condition. Without it, the conditions are joined with `AND`.                                                                                  |
| `timeFrameFilter` (`dateColumn`, `interval`, `startDate`, `endDate`) | `AND`ed onto `WHERE`: a SOQL date literal for a relative interval (table below), or `>= startDate AND <= endDate` for a custom range, through `DAY_ONLY` on a datetime. "All time" adds nothing. |
| `params`                                                             | `AND`ed onto `WHERE`: each standard filter's condition, from the report type's map.                                                                                                              |
| `crossFilters`, `operation` `with`                                   | `primaryTableColumn IN (SELECT relatedTableJoinColumn FROM relatedTable WHERE …)`, its own `criteriaItems` becoming the subquery's `WHERE`.                                                      |
| `crossFilters`, `operation` `without`                                | The same, as `NOT IN`.                                                                                                                                                                           |
| `groupingsDown`, then `groupingsAcross` (detail mode)                | `ORDER BY` each grouping field in its `sortOrder`, before the sort column, so the rows come out grouped as in the report.                                                                        |
| `sortColumn` / `sortOrder`                                           | `ORDER BY`, after the groupings.                                                                                                                                                                 |
| `rowLimit`                                                           | `LIMIT`.                                                                                                                                                                                         |
| `scope` `organization` (or none)                                     | Nothing.                                                                                                                                                                                         |
| `scope` `user` ("My accounts", "My opportunities"…)                  | `AND`ed onto `WHERE`: `OwnerId = '<running user's ID>'`. On a custom report type, the owner is the base object's, reached by its relationship path from the FROM object (`Account.OwnerId`).     |
| Other `scope` values on a standard type                              | The type's scope condition from the table above, such as `Owner.Type = 'Queue'`.                                                                                                                 |

**Filter operators:**

| `operator`       | One value                                                       | Comma-separated values                      |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------- |
| `equals`         | `F = v` (`F = null` if empty)                                   | `F IN (v1, v2)`                             |
| `notEqual`       | `F != v`                                                        | `F NOT IN (v1, v2)`                         |
| `lessThan`       | `F < v`                                                         | gap                                         |
| `greaterThan`    | `F > v`                                                         | gap                                         |
| `lessOrEqual`    | `F <= v`                                                        | gap                                         |
| `greaterOrEqual` | `F >= v`                                                        | gap                                         |
| `contains`       | `F LIKE '%v%'`                                                  | `(F LIKE '%v1%' OR F LIKE '%v2%')`          |
| `notContain`     | `(NOT F LIKE '%v%')`                                            | `(NOT F LIKE '%v1%' AND NOT F LIKE '%v2%')` |
| `startsWith`     | `F LIKE 'v%'`                                                   | `(F LIKE 'v1%' OR F LIKE 'v2%')`            |
| `includes`       | `F INCLUDES ('v')`                                              | `F INCLUDES ('v1', 'v2')`                   |
| `excludes`       | `F EXCLUDES ('v')`                                              | `F EXCLUDES ('v1', 'v2')`                   |
| `within`         | gap (`DISTANCE` needs a location the report stores differently) |                                             |

Each value is written by the field's type:

- **Text and picklist values** are quoted, with `\` and `'` escaped, and `%` and `_` escaped inside
  `LIKE`.
- **Numbers, currency and percent** are written as they are, once checked to be numbers.
- **Booleans** (`1`/`0`, or `true`/`false`) become `TRUE` or `FALSE`.
- **Dates:** a value that's already a SOQL date literal, such as `THIS_MONTH` or `LAST_N_DAYS:30`,
  is written as it is. An absolute date (`1/15/2026` or `2026-01-15`) becomes `2026-01-15`. Several
  values that include a date literal are written with `OR`, since date literals can't go in `IN`.
- **Datetimes:** a date-only value compares the day, `DAY_ONLY(CreatedDate) = 2026-01-15`. A midnight
  value with `>=` or `<` (how the report saves a date filter on a datetime) is the same whole-day
  comparison. Any other value with a time is a gap: the report stores it in the saving user's time
  zone, which the metadata doesn't record, so no UTC datetime can be written for it.
- **A field whose type isn't known** (a standard field, converted from source without an org) is
  written as text, with a `field-type` warning, since the query might not run.
- **A value that can't be parsed** for its type is a gap, and the condition is left out.

Leaving one condition out of filter logic that uses `OR` or `NOT` would change which records match.
So if any condition is a gap, and the logic isn't purely `AND`, every filter condition is left out
with a `filter-logic` warning, rather than producing a looser or stricter query without saying so.
The same applies to a condition on a child subquery's object, which can't sit inside the main
query's logic. The time frame, scope and other clauses stay.

**Relative intervals** (`timeFrameFilter.interval`), as the Metadata API stores each standard date
filter the Analytics API offers. A range with no single SOQL literal is the `OR` of two, such as
`(CloseDate = LAST_YEAR OR CloseDate = THIS_YEAR)`.

| `interval`                                                  | SOQL literals                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| `INTERVAL_CURFY`, `PREVFY`, `NEXTFY`                        | `THIS_FISCAL_YEAR`, `LAST_FISCAL_YEAR`, `NEXT_FISCAL_YEAR`          |
| `INTERVAL_PREV2FY`, `AGO2FY`                                | `LAST_N_FISCAL_YEARS:2`, `N_FISCAL_YEARS_AGO:2`                     |
| `INTERVAL_PREVCURFY`, `PREVCUR2FY`, `CURNEXTFY`             | the previous one or two, or the next, `OR` `THIS_FISCAL_YEAR`       |
| `INTERVAL_CURRENT`, `PREV1`, `NEXT1` (fiscal quarters)      | `THIS_FISCAL_QUARTER`, `LAST_FISCAL_QUARTER`, `NEXT_FISCAL_QUARTER` |
| `INTERVAL_CURPREV1`, `CURNEXT1`, `CURNEXT3`                 | `THIS_FISCAL_QUARTER` `OR` the last one, next one, or next three    |
| `INTERVAL_CURY`, `PREVY`, `NEXTY`                           | `THIS_YEAR`, `LAST_YEAR`, `NEXT_YEAR`                               |
| `INTERVAL_PREV2Y`, `AGO2Y`                                  | `LAST_N_YEARS:2`, `N_YEARS_AGO:2`                                   |
| `INTERVAL_PREVCURY`, `PREVCUR2Y`, `CURNEXTY`                | the previous one or two, or the next, `OR` `THIS_YEAR`              |
| `INTERVAL_CURRENTQ`, `PREVQ`, `NEXTQ`                       | `THIS_QUARTER`, `LAST_QUARTER`, `NEXT_QUARTER`                      |
| `INTERVAL_CURPREVQ`, `CURNEXTQ`, `CURNEXT3Q`                | `THIS_QUARTER` `OR` the last one, next one, or next three           |
| `INTERVAL_LASTMONTH`, `THISMONTH`, `NEXTMONTH`              | `LAST_MONTH`, `THIS_MONTH`, `NEXT_MONTH`                            |
| `INTERVAL_LASTTHISMONTH`, `THISNEXTMONTH`                   | `THIS_MONTH` `OR` the last or next one                              |
| `INTERVAL_LASTWEEK`, `THISWEEK`, `NEXTWEEK`                 | `LAST_WEEK`, `THIS_WEEK`, `NEXT_WEEK`                               |
| `INTERVAL_YESTERDAY`, `TODAY`, `TOMORROW`                   | `YESTERDAY`, `TODAY`, `TOMORROW`                                    |
| `INTERVAL_LASTn`, `INTERVAL_NEXTn` (n = 7, 30, 60, 90, 120) | `LAST_N_DAYS:n`, `NEXT_N_DAYS:n`                                    |
| `INTERVAL_CUSTOM`                                           | `startDate` / `endDate`                                             |

Fiscal quarters are the unsuffixed names (`INTERVAL_CURRENT`); calendar quarters end in `Q`. The
operators in the table above were confirmed the same way. Any unknown interval is a gap.

### `--aggregate`

For a summary or matrix report, the query groups as the report does:

- **`GROUP BY`** `groupingsDown`, then `groupingsAcross`. A date grouping's `dateGranularity`
  becomes a date function:

  | `dateGranularity` | `GROUP BY`                                          |
  | ----------------- | --------------------------------------------------- |
  | `Day`             | the field itself; `DAY_ONLY(field)` for a datetime  |
  | `Week`            | `CALENDAR_YEAR(field), WEEK_IN_YEAR(field)`         |
  | `Month`           | `CALENDAR_YEAR(field), CALENDAR_MONTH(field)`       |
  | `Quarter`         | `CALENDAR_YEAR(field), CALENDAR_QUARTER(field)`     |
  | `Year`            | `CALENDAR_YEAR(field)`                              |
  | `FiscalQuarter`   | `FISCAL_YEAR(field), FISCAL_QUARTER(field)`         |
  | `FiscalYear`      | `FISCAL_YEAR(field)`                                |
  | `MonthInYear`     | `CALENDAR_MONTH(field)`, deliberately merging years |
  | `DayInMonth`      | `DAY_IN_MONTH(field)`                               |

  The year goes alongside each period so that periods of different years aren't merged. Salesforce
  writes `Day` onto every grouping when it saves a report, date or not, so `Day` on a non-date field
  means nothing and the field is grouped as it is.

- **`SELECT`** the grouping expressions, `COUNT(Id) RecordCount`, and one aggregate per entry in a
  column's `aggregateTypes`:

  | `aggregateTypes` | Aggregate        |
  | ---------------- | ---------------- |
  | `Sum`            | `SUM`            |
  | `Average`        | `AVG`            |
  | `Maximum`        | `MAX`            |
  | `Minimum`        | `MIN`            |
  | `Unique`         | `COUNT_DISTINCT` |

  Each aggregate gets an alias such as `Amount_Sum`.

- **`WHERE`** is the same as in detail mode.
- **`ORDER BY`** is the grouping expressions, in each grouping's `sortOrder`.
- **`LIMIT`** is left out. In the report, the row limit applies to detail rows, not to groups.

Subtotals and the grand total aren't reproduced. `GROUP BY ROLLUP` could add them, but it changes
the shape of every row. See Alternatives.

### Gaps

Each gap has a code, so `--json` consumers can filter on it. With `--strict`, any gap exits 1.

| Code               | Report element                                                                                                                                                                   | What happens                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `unmapped-column`  | A column with no mapping on a standard report type                                                                                                                               | Left out of `SELECT`, `WHERE` or `ORDER BY`.  |
| `bucket-field`     | `buckets`                                                                                                                                                                        | Columns and filters that use it are left out. |
| `row-formula`      | `customDetailFormulas`                                                                                                                                                           | Left out.                                     |
| `summary-formula`  | `aggregates`                                                                                                                                                                     | Left out (also with `--aggregate`).           |
| `column-to-column` | A filter with `columnToColumn` set                                                                                                                                               | Left out. SOQL can't compare two fields.      |
| `operator`         | `within`, or a comparison operator with several values                                                                                                                           | Left out.                                     |
| `value`            | A value that can't be parsed for its field's type, a datetime value with a time, or an unknown interval                                                                          | Left out.                                     |
| `field-type`       | A filter value on a field whose type isn't known (from source, without an org)                                                                                                   | Written as text; the query may not run.       |
| `filter-logic`     | A gap, or a child subquery's condition, inside filter logic that isn't purely `AND`; or logic that can't be read                                                                 | Every filter condition is left out.           |
| `scope`            | `scope` other than `organization` and `user`, such as "My team's" (`team`). Or `user` with no org to identify the running user, or on a base object with no `OwnerId`            | No owner condition is added.                  |
| `hierarchy-filter` | `roleHierarchyFilter`, `territoryHierarchyFilter` or `userFilter`                                                                                                                | Left out.                                     |
| `cross-filter`     | A cross filter that SOQL's semi-join rules can't take: more than two, or one inside `OR` logic                                                                                   | Left out.                                     |
| `historical`       | `historicalSelector` (historical trending reports)                                                                                                                               | Left out.                                     |
| `other`            | A standard filter (`params`) value the map doesn't know, `dataCategoryFilters`, `division`, `currency`, an unknown summary or date grouping, a row limit on a parent-child query | Left out, or applied as described.            |

### `@simplysf/simply-analytics-core` API

| Export                                                                                      | Purpose                                                                                                                           |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `parseReport(xml)`, `parseReportType(xml, name)`                                            | Read the Metadata API XML into `ReportDefinition` and `ReportTypeDefinition`.                                                     |
| `reportFromMetadata(raw)`, `reportTypeFromMetadata(raw, name?)`                             | The same from `readMetadata`'s object form, so both inputs end in the same model.                                                 |
| `reportToSoql(report, options)`                                                             | Options: `resolver`, `aggregate`. Returns `{ soql, object, mode, warnings, notices }`. It's async only because the resolver is.   |
| `SchemaResolver`                                                                            | An interface: `describeObject(name)`, `reportType(name)`, and optionally `runningUser()`.                                         |
| `projectSchemaResolver(projectDir)`, `orgSchemaResolver(connection)`, `chainResolvers(...)` | Resolvers backed by the project, by an org, and by several, merging their fields and relationships with the first answer winning. |
| `builtInSchemaResolver()`                                                                   | The standard relationships between the supported standard objects, always chained last.                                           |
| `readOrgReport(connection, idOrFullName)`, `isReportId(value)`                              | Turn an ID into a full name, and read the report through `readMetadata`.                                                          |
| `STANDARD_REPORT_TYPES`, `KNOWN_INTERVALS`                                                  | The curated report type maps, and the intervals that convert.                                                                     |

## Alternatives considered

**Put it in `simply-data`, as `sf simply data report soql`.** This would mean no new packages and no
new registrations. Rejected in favor of a topic of its own: reports and dashboards are likely to
gather more commands, and `simply-data` is about moving files in and out of an org.

**Read org reports through the Analytics REST API** (`/analytics/reports/{id}/describe`). It reads
any report the user can see, including personal folders, by ID, in one call. Rejected as the first
version's only org path: its JSON (`detailColumns`, `reportFilters`, `standardDateFilter`) is a
different shape from the metadata, which would mean a second parser to keep in step. It also doesn't
describe custom report type joins, so `readMetadata('ReportType', …)` would still be needed.
`readMetadata` returns exactly what's in the source, so both inputs share one tested parser. A
personal-folder report is reported as not found instead.

**Leave "My" scope as a gap.** A query with a fixed user ID is wrong for anyone else who reuses it.
But a query with no owner condition returns everyone's records, which is further from the report.
The ID of the user running the command matches what that user sees in the report, and the notice
makes the substitution visible.

**Run the report and skip SOQL.** The Analytics API can run a report and return its rows. That's a
different need, and it's capped at 2,000 detail rows. The SOQL is what a developer takes into Apex,
a data load or an integration.

**Write warnings as comments in the query.** SOQL has no comment syntax, so the query would no
longer run. Warnings go to standard error and `--json` instead.

**Refuse any report that can't be converted exactly.** Most real reports have at least one bucket
field or formula column. A tool that refuses them is a tool nobody uses. Best effort with explicit
warnings, and `--strict` for pipelines that need exactness, keeps both uses.

**Always produce an aggregate query for summary and matrix reports.** The detail query is the more
common need: the records behind the report. `--aggregate` keeps the summary available.

**`GROUP BY ROLLUP` for subtotals.** It reproduces the report's subtotals, but it adds rows with
`null` grouping values that callers would have to recognize. Left for later, behind its own flag if
asked for.

**Map every standard report type in the first version.** There are hundreds, many specific to a
cloud or a feature. Five common types, kept as data that's easy to extend, cover most reports.

## Implementation plan

Per the cross-repo recipe ([0027](0027-core-extraction-round-1-post-split.md)), and as for
[0042](0042-settings-address-states.md), core first:

1. **Confirm the enums against real reports.** Done in a scratch org: each standard date filter,
   operator, granularity, summary, scope and standard filter the Analytics API offers was saved on a
   report and read back through the Metadata API, and custom report types with inner, outer and
   two-level joins were created. This doc's tables were corrected from what came back.
2. **`simply-plugins-core`:** add `packages/simply-analytics-core` in the standard `-core` shape. It
   depends on `@salesforce/core`, `@simplysf/simply-core` (`workspace:^`) and `fast-xml-parser`.
   - `src/model.ts`, `src/parse.ts`: the model, and both readers.
   - `src/schema.ts`: `SchemaResolver`, `chainResolvers`, `builtInSchemaResolver`.
   - `src/resolvers/projectSchemaResolver.ts`, `src/resolvers/orgSchemaResolver.ts`.
   - `src/readOrgReport.ts`.
   - `src/standardReportTypes.ts`: the curated maps.
   - `src/soql/`: `intervals.ts`, `values.ts` (one condition), `booleanFilter.ts`, `plan.ts` (FROM
     object and column resolution), `clauses.ts` (WHERE clauses and gaps), `reportToSoql.ts`
     (assembly), `types.ts`.
   - The barrel, `test/index.test.ts`, the README `## API` section, and `CONTRIBUTING.md`, including
     how to add a standard report type.

   Register it in `eslint.config.mjs`, the README and CONTRIBUTING tables, and the docs site (typedoc
   plugin, guide, sidebar, landing card). It's committed at `0.1.0`. Publish the first release by
   hand, then attach trusted publishing, as in 0042.

3. **`simply-plugins`:** add `packages/simply-analytics`, scaffolded from `simply-settings`, with
   topics `simply → analytics → report`. Add:
   - `src/commands/simply/analytics/report/soql.ts`
   - `messages/simply.analytics.report.soql.md`
   - unit tests
   - this doc as 0076

   Depend on `^0.2.0`, with a `minimumReleaseAgeExclude` entry. Run `pnpm run build` and
   `pnpm run readme`.

4. **Register it** in `packages/simply` (`oclif.plugins`, `dependencies`, snapshot wireit), in
   `OTHER_PLUGIN_DIRS` and the site sidebar, as a homepage tile, and in the root README and
   CONTRIBUTING tables. Then `pnpm --filter site run sync`.
5. Add the index rows in both repos, and update Status when the PRs land.

## Testing

**Core unit tests (vitest), on fixtures retrieved from the scratch org** (`test/fixtures/project`:
nine reports across the five standard types and two custom report types, the custom report types,
and custom fields). The expected query for each fixture report is one that ran in that org and
returned the same row count as the report itself, so the tests pin verified output, not output
that merely looks right.

- **Parsing:** every field of the model, including single-element arrays, which `fast-xml-parser`
  returns as objects unless told otherwise.
- **Operators:** each operator with one and with several values. Escaping of `'`, `\`, `%` and `_`.
  Empty values (`= null`). Each field type's value formatting.
- **Filter logic:** default `AND`; nested `booleanFilter`; a gap inside `AND` logic, which drops only
  that condition; a gap inside `OR` logic, which drops the whole `WHERE` with `filter-logic`.
- **Dates:** every interval, a custom range on a date and on a datetime field, and an unknown
  interval, which is a gap.
- **FROM choice:** each standard type; a custom report type with one, two and three inner joins
  (FROM the deepest object, with parent paths); an outer join (child subquery, `parent-child` mode);
  `Account$Owner.Name`-style lookups.
- **Cross filters:** `with` and `without`; a third cross filter, and one inside `OR`, are gaps.
- **Aggregate mode:** summary and matrix reports; each granularity, including month with
  `CALENDAR_YEAR`; each aggregate type; refused on a tabular report and in `parent-child` mode.
- **Gaps:** each code is reported with its element, and the query is still produced.
- **Resolvers:** project only, org only (stubbed `describeSObject` and `readMetadata`), chained, and
  an unresolvable custom report type, which is an error.
- **`readOrgReport`:** by full name, and by 15- and 18-character ID. Not-found errors for an unknown
  ID, an unknown full name, and a personal folder report, each naming what it looked for.
- **"My" scope:** `OwnerId` with the running user's ID on a standard type; the base object's owner
  path on a custom report type; a `scope` gap with no org, and on a base object without `OwnerId`;
  the standard-error notice.

**Plugin unit tests:**

- Exactly one of `--file` and `--report`, and `--report` without `--target-org`, are refused.
- The query, and nothing else, goes to standard output, and warnings go to standard error.
- `--output-file` writes only the query.
- `--strict` exits 1 when there's a gap and 0 when there isn't.
- The `--json` shape.

**Against a scratch org,** for each fixture report: convert it both from its file and from the
org (checking both give the same model), run the query, and compare with running the report through
the Analytics API (`factMap['T!T'].aggregates` `RowCount`, with details off). Every detail query
returned the report's row count. Every mapped standard column, scope condition and standard filter
condition was also run as a query. This was done by hand during implementation; a plugin NUT that
repeats it is the way to keep the maps honest as Salesforce changes them, and comes with the plugin.

## Open questions

- **Joined reports.** Each block could become its own query. Not in the first version.
- **Activities report types.** These cover Tasks and Events together, which no single SOQL query
  can. Out of scope until someone needs it.
