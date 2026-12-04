# Contributing to @simplysf/simply-analytics-core

Report-to-SOQL conversion. This package is part of the [`simply-plugins-core`](https://github.com/SimplySF/simply-plugins-core) monorepo.

**Start with the [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md).** It covers repository structure, environment setup, commit conventions, versioning and publishing, CI, git hooks, and the pull request process — all of which apply here. This file covers only what is specific to this package.

## Working on this package

Run from this directory to target just this package:

```sh
pnpm run build       # compile + lint
pnpm test            # the full gate CI runs
pnpm run test:only   # just the unit tests, skipping lint and the doc gates
pnpm run lint
```

## This is a library, not a CLI plugin

There are no commands, no `command-snapshot.json`, and no `messages/` help text here. `@simplysf/simply-analytics-core` is meant to be usable directly by projects outside this repo too. Hold its README, versioning, and dependency footprint to that bar.

## Where things are

| File                         | What it does                                                                                               |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/parse.ts`               | Report and report type XML, and `readMetadata`'s object form, into the model in `src/model.ts`.            |
| `src/standardReportTypes.ts` | Each supported standard report type's column map, scopes and standard filters.                             |
| `src/soql/plan.ts`           | Which object the query is FROM, and where each column lives.                                               |
| `src/soql/clauses.ts`        | WHERE clauses: filters, time frame, scope, standard filters, cross filters; and the warnings for the rest. |
| `src/soql/values.ts`         | One filter condition: operators, value formats, escaping.                                                  |
| `src/soql/reportToSoql.ts`   | Assembles the detail, parent-child or aggregate query.                                                     |

## The fixtures are the contract with Salesforce

Report metadata's column names, operators, value formats and interval names aren't documented in
one place, and some differ from what the Analytics API shows. `test/fixtures/project/` holds
reports and report types **retrieved from a real org**, and the expected queries in
`test/soql/reportToSoql.test.ts` are ones that ran in that org and returned the same row count as
the report. Keep it that way: when adding a case, create the report in an org, retrieve it, and
check that the query runs and matches before writing its expected SOQL. Don't hand-write report XML
for a fixture unless no org can produce it.

## Adding a standard report type

1. Add an entry to `STANDARD_REPORT_TYPES` in `src/standardReportTypes.ts`: the FROM `object`, the
   `objects` whose custom fields its columns can include (with their path from the FROM object),
   each column's SOQL field and type, each scope's condition (`{userId}` stands for the running
   user's ID; `null` means no condition; a scope left out of the map is a gap), and its standard
   filters (`params`, the same way).
2. Get the column names from the org, not from documentation: the Analytics API's
   `GET /analytics/reportTypes/<Type>` lists them, and a report saved with them retrieves their
   metadata names, which can differ.
3. Run every mapped field, scope and param condition as a query in an org, then add a retrieved
   fixture report of the type with a test.
4. Add the type to the lists in this package's README and in the plugin's command help.
