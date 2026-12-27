# @simplysf/simply-core

[![NPM](https://img.shields.io/npm/v/@simplysf/simply-core?label=@simplysf/simply-core)](https://npmjs.com/@simplysf/simply-core) [![Downloads/week](https://img.shields.io/npm/dw/@simplysf/simply-core.svg)](https://npmjs.com/@simplysf/simply-core) [![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt)

Everyday helpers for Node.js code that talks to Salesforce: query and export records, write CSV, retry flaky calls, check API limits, and work with GitHub or GitLab. It's a plain library, not a Salesforce CLI plugin, and the other `@simplysf` packages are built on it.

It deliberately does **not** depend on `@salesforce/sf-plugins-core`. Anything needing the oclif flag or command layer belongs in [`@simplysf/simply-plugin-kit`](https://github.com/SimplySF/simply-plugins/tree/main/packages/simply-plugin-kit) instead.

## Install

```bash
npm install @simplysf/simply-core
```

## Primary functions

Start here. Each link goes to a worked example in the [simply-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-core/).

| You want to…                                                         | Use                                                                                                                                          |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Loop over any SOQL query, small or huge, as JavaScript values        | [`queryTyped`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#querying-records)                                          |
| Loop over any SOQL query as CSV text                                 | [`queryRecords`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#querying-records-as-csv-text)                            |
| Write records to a CSV file                                          | [`writeRecordsToCsvFile`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#exporting-to-csv)                               |
| Filter a query on a long list of IDs or names                        | [`chunkedInQuery`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#filtering-on-a-long-list-of-values)                    |
| Run async work over many items, a few at a time                      | [`mapConcurrent`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#running-work-in-batches)                                |
| Retry a flaky call, waiting longer each time                         | [`retryWithBackoff`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#retrying-a-flaky-call)                               |
| Check that a run fits in the org's remaining daily API requests      | [`checkApiBudget`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#checking-the-daily-api-budget)                         |
| Work with branches, merge requests, and releases on GitHub or GitLab | [`createVcsProvider`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#talking-to-github-or-gitlab)                        |
| Log in to an org with a Connected App's client credentials           | [`authenticateClientCredentials`](https://simplysf.github.io/simply-plugins-core/guides/simply-core/#authenticating-with-client-credentials) |

## Quick start

```ts
import { Org } from '@salesforce/core';
import { queryRecords, queryTyped, writeRecordsToCsvFile } from '@simplysf/simply-core';

// Any org you've logged in to with `sf`.
const org = await Org.create({ aliasOrUsername: 'my-org' });
const connection = org.getConnection();

// Work with the records...
type Account = { Id: string; Name: string; AnnualRevenue: number | null };
for await (const account of queryTyped<Account>(connection, 'SELECT Id, Name, AnnualRevenue FROM Account')) {
  console.log(account.Name, account.AnnualRevenue ?? 0);
}

// ...or save them to a file.
const soql = 'SELECT Id, Name, AnnualRevenue FROM Account';
await writeRecordsToCsvFile(queryRecords(connection, soql), './accounts.csv', ['Id', 'Name', 'AnnualRevenue']);
```

## All exports

Most projects need only the [primary functions](#primary-functions). The rest are building blocks, types, and constants.

Everything below is exported from the package root. For worked examples, when to use each helper,
and the gotchas, see the [simply-core guide](https://simplysf.github.io/simply-plugins-core/guides/simply-core/).

### Authentication

| Export                                                        | Description                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authenticateClientCredentials(options)`                      | Authenticates via the OAuth 2.0 Client Credentials grant — a flow the Salesforce CLI has no built-in support for (only web, JWT, and SFDX auth-url). Proxies `@jsforce/jsforce-node`'s OAuth2 token exchange into `@salesforce/core`'s `AuthInfo`, the same way the JWT flow hands off its own token internally, so the resulting org is persisted and alias-able like any other `sf`-authenticated org. |
| `ClientCredentialsAuthOptions`, `ClientCredentialsAuthResult` | Option and result types.                                                                                                                                                                                                                                                                                                                                                                                 |

```ts
import { authenticateClientCredentials } from '@simplysf/simply-core';

const { username } = await authenticateClientCredentials({
  loginUrl: 'https://my-org.my.salesforce.com',
  consumerKey: 'consumer-key',
  consumerSecret: 'consumer-secret', // or consumerSecretFile: './consumer-secret.txt'
  alias: 'my-org',
  setDefault: true,
});
// -> persisted, usable as --target-org my-org anywhere in the sf/simply ecosystem
```

The Connected App's OAuth policy must include the `api` and `id`/`openid` scopes — `AuthInfo` resolves the username/org ID via `services/oauth2/userinfo`, which depends on them. Client Credentials tokens run as the single "run as" user configured on the Connected App in Setup, not a per-request user. The login isn't renewed when its access token expires, because the consumer secret isn't stored; call the function again. If that user was already logged in another way, such as with JWT, this login replaces those credentials and keeps the user's aliases.

### Querying

| Export                                                              | Description                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queryTyped<T>(conn, soql, options?)`                               | Async generator yielding records with JavaScript values: booleans, numbers, `null`, and nested parents, the same over REST and Bulk API 2.0. `api` is `auto` (default), `rest`, or `bulk2`.                                                                                                          |
| `queryRecords(conn, soql, options?)`                                | Async generator yielding flat, string-valued records, for CSV. Picks its own transport: up to `bulkThreshold` (default 2000) it uses REST, one page at a time; above it, `streamBulkQuery`, so memory stays flat at any result size. Not for Tooling API queries — Bulk API v2 doesn't support them. |
| `chunkedInQuery(conn, values, buildSoql, options)`                  | Runs a query once per chunk of `values`, splicing each chunk into a quoted `IN (...)` clause, and returns every record from every chunk. Use when an `IN` list would otherwise exceed SOQL's length limit.                                                                                           |
| `escapeSoqlLiteral(value)`                                          | Escapes a value for use inside a single-quoted SOQL string literal.                                                                                                                                                                                                                                  |
| `ChunkedInQueryOptions`, `QueryRecordsOptions`, `QueryTypedOptions` | Option types for the query helpers.                                                                                                                                                                                                                                                                  |

```ts
import { queryTyped } from '@simplysf/simply-core';

type Account = { Id: string; AnnualRevenue: number | null; Owner: { Name: string } | null };

for await (const account of queryTyped<Account>(connection, 'SELECT Id, AnnualRevenue, Owner.Name FROM Account')) {
  console.log(account.Id, account.AnnualRevenue ?? 0, account.Owner?.Name);
}
```

`queryTyped` returns datetimes as ISO text in UTC, dates as `YYYY-MM-DD` text, and a parent as `null` when every
selected field of it is null. The type parameter isn't checked at run time. Bulk API 2.0 returns only text, so its
field types come from describing each object in the query, once per connection. `auto` uses REST for queries whose
fields Bulk API 2.0 can't return as typed values, such as compound addresses; `bulk2` fails with
`BulkQueryNotSupportedError` instead.

`queryRecords` yields the same record shape on both transports, the shape of Bulk API v2's CSV:
every value is a string, `null` is `''`, and relationship fields are flat keys (`record['Owner.Name']`).
To decide on a transport it first runs a `SELECT COUNT()` version of the query, which is one extra API request.
Queries Bulk API v2 can't run (aggregates, `GROUP BY`, `OFFSET`, `TYPEOF`, child subqueries) skip the count and use REST.

`queryTyped`, `queryRecords`, and `chunkedInQuery` return every matching record over REST, not the first 10,000 that
`Connection#autoFetchQuery` stops at by default. A limit the user has set themselves, with the
Salesforce CLI's `org-max-query-limit`, still applies. `queryTyped` and `queryRecords` stream them a page at a time;
`chunkedInQuery` returns an array, so it holds them all.

```ts
import { queryRecords, writeRecordsToCsvFile } from '@simplysf/simply-core';

for await (const account of queryRecords(connection, 'SELECT Id, Name, Owner.Name FROM Account')) {
  console.log(account.Id, account['Owner.Name']);
}

// Or straight to a file: `columns` sets the header and order, and unlisted keys are dropped.
const { recordCount } = await writeRecordsToCsvFile(
  queryRecords(connection, 'SELECT Id, Name, Owner.Name FROM Account'),
  './accounts.csv',
  ['Id', 'Name', 'Owner.Name'],
);
```

Pass `chunkedInQuery` **raw** values: it escapes and quotes each one itself. Chunks run one after
another. The records are the raw REST shape, typed as the `T` you pass but not checked.
`tolerateFailure: true` skips failing chunks silently, so use it only for optional enrichment.

```ts
import { chunkedInQuery } from '@simplysf/simply-core';

const contacts = await chunkedInQuery<{ Id: string; AccountId: string }>(
  connection,
  accountIds,
  (inClause) => `SELECT Id, AccountId FROM Contact WHERE AccountId IN (${inClause})`,
  { chunkSize: 300 },
);
```

`escapeSoqlLiteral` doesn't add the surrounding quotes, and doesn't escape the `LIKE` wildcards `%` and
`_`. For a literal `LIKE` match, follow it with `.replaceAll('%', '\\%').replaceAll('_', '\\_')`.

### Bulk API v2 streaming export

| Export                                                                                                           | Description                                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `streamBulkQuery(conn, soql, opts?)`                                                                             | Runs a SOQL query through Bulk API v2 and returns the merged CSV results as one `Readable`. |
| `streamBulkQueryToFile(conn, soql, path, opts?)`                                                                 | The same, written straight to a file — the common case.                                     |
| `SkipFirstLineTransform`                                                                                         | Strips the duplicate header row from each result page after the first.                      |
| `StreamBulkQueryOptions`, `StreamBulkQueryResult`, `StreamBulkQueryToFileOptions`, `StreamBulkQueryToFileResult` | Option and result types.                                                                    |

`Connection.bulk2.query()` (jsforce's own convenience method) routes each result page through jsforce's legacy HTTP transport, which fully buffers each page into memory before your code can consume it — defeating streaming for large exports. These helpers avoid that by fetching result pages directly with `undici`, converting the response body straight to a Node stream, and piping it onward. jsforce is still used for job creation and polling; only the result-page fetch bypasses it.

Use `streamBulkQuery` directly when you want to consume or transform the results without ever touching the filesystem — e.g. piping the CSV stream through `csv-parse` to process records one at a time, the same way `queryRecords` uses it internally above its `bulkThreshold`:

```ts
import { parse } from 'csv-parse';
import { streamBulkQuery } from '@simplysf/simply-core';

const { jobId, numberRecordsProcessed, stream } = await streamBulkQuery(connection, 'SELECT Id, Name FROM Account');

for await (const record of stream.pipe(parse({ columns: true })) as AsyncIterable<Record<string, string>>) {
  console.log(record.Id, record.Name);
}
```

Memory stays flat regardless of result set size — pages are fetched lazily as the stream is consumed, not buffered up front. Use `streamBulkQueryToFile` instead for the common "just write it to disk" case:

```ts
import { streamBulkQueryToFile } from '@simplysf/simply-core';

const result = await streamBulkQueryToFile(connection, 'SELECT Id, Name FROM Account', './accounts.csv');
// { jobId: '750...', numberRecordsProcessed: 42 }
```

### CSV files

| Export                                                | Description                                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createCsvFileWriter(outputPath, columns)`            | Opens a streaming CSV writer, for writing rows incrementally without holding them all in memory.                                                                                  |
| `writeRecordsToCsvFile(records, outputPath, columns)` | Pipes an `AsyncIterable` of records — e.g. `queryRecords()` — straight to a CSV file. Resolves to `{ recordCount }`.                                                              |
| `readCsvRecords(filePath, options?)`                  | Streams a CSV file's rows as string-valued records keyed by the header. Strips a BOM and detects line endings. `options.columnDelimiter` names the delimiter, `COMMA` by default. |
| `COLUMN_DELIMITERS`                                   | The delimiters `columnDelimiter` accepts, by the names the Bulk APIs use, and their characters.                                                                                   |
| `ColumnDelimiter`, `CsvReadOptions`, `CsvRecord`      | Types for `readCsvRecords`.                                                                                                                                                       |
| `CsvFileWriter`                                       | The writer handle returned by `createCsvFileWriter`.                                                                                                                              |

Use `writeRecordsToCsvFile` when every record goes to one file. Use `createCsvFileWriter` to route records
between files or write from concurrent tasks: `await` each `write()` (it respects backpressure) and always
`await end()`, ideally in a `finally`. Both write booleans as `true`/`false`.

### `sfdx-project.json`

| Export                                                                  | Description                                                                                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readSfdxProject(dir?)`                                                 | Reads and parses the project file (default: `process.cwd()`). Throws `ENOENT` if it's missing, and `SfError` if `packageDirectories` isn't an array. |
| `getDefaultPackageDirectory(project)`                                   | Returns the entry flagged `default: true`.                                                                                                           |
| `getPluginConfig(source, keyPath)`                                      | Walks a dot-delimited path (e.g. `plugins.simply.dependencies.ignore`) through any object, returning `undefined` if any segment is missing.          |
| `SFDX_PROJECT_FILE_NAME`                                                | `'sfdx-project.json'`.                                                                                                                               |
| `SfdxProject`, `SfdxPackageDirectory`, `SfdxPackageDirectoryDependency` | Types for the parsed file.                                                                                                                           |

### Package IDs

| Export                                                                                                                                         | Description                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `isPackage2Id`, `isPackage2VersionId`, `isSubscriberPackageId`, `isSubscriberPackageVersionId`                                                 | Prefix predicates for the four package ID kinds.                  |
| `PACKAGE_PREFIX_PACKAGE2`, `PACKAGE_PREFIX_PACKAGE2_VERSION`, `PACKAGE_PREFIX_SUBSCRIBER_PACKAGE`, `PACKAGE_PREFIX_SUBSCRIBER_PACKAGE_VERSION` | The prefixes those predicates check (`0Ho`, `05i`, `033`, `04t`). |

### Metadata package attribution

| Export                                                              | Description                                                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resolvePackageNamesByApiName(conn, apiNames, options?)`            | Maps metadata API names to the installed package that owns them.                                                                                 |
| `resolvePackageNamesBySubjectId(conn, subjectIds, options?)`        | Maps component IDs to their unlocked (2GP) package via `Package2Member`. Map keys are **15-character** IDs; components in no package are absent. |
| `normalizePublisherName(publisherName, fallbackLabel)`              | Normalizes a publisher name for display, falling back to `fallbackLabel` when absent.                                                            |
| `LOCAL_PACKAGE_LABEL`, `LOCAL_PUBLISHER_NAME`                       | Labels used for metadata that belongs to the org itself rather than an installed package.                                                        |
| `ResolvePackageNamesByApiNameOptions`, `ResolvePackageNamesOptions` | Option types.                                                                                                                                    |

### Config files

| Export                                                | Description                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| `loadJsonConfig(path, schema)` / `loadJsonConfigSync` | Reads a JSON config file and validates it against a schema. |
| `parseJsonConfig(contents, schema)`                   | The same, from an already-read string.                      |
| `ConfigSchema`, `JsonConfigResult`                    | Schema and result types.                                    |

A schema failure is **returned** as `{ success: false, message }`, so you can report it in your own error.
A missing file or invalid JSON still throws. Any zod schema works as the `schema`.

```ts
import { z } from 'zod';
import { loadJsonConfig } from '@simplysf/simply-core';

const result = await loadJsonConfig(
  './dedupe.json',
  z.object({ sobject: z.string(), matchFields: z.array(z.string()) }),
);
if (!result.success) throw new Error(`Invalid config: ${result.message}`);
const { sobject, matchFields } = result.data;
```

### `.sfdevrc.json`

The project-local config file shared by the SimplySF plugins. This package owns the platform-agnostic
base fields; each consumer adds and validates its own sections. See
[design doc 0059](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0059-sfdevrc-shared-config.md).

```json
{
  "vcs": { "provider": "gitlab", "host": "gitlab.example.com", "projectId": "12345" },
  "alm": { "provider": "jira", "projectKeys": ["ABC"], "host": "example.atlassian.net" },
  "branchRegex": "^(feature|bugfix)/ABC-\\d+"
}
```

| Export                                                                      | Description                                                                                                                                        |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadSfDevRc({ cwd, schema, warn, env })`                                   | Reads `.sfdevrc.json` (or legacy `.sfdevrc`), rewrites legacy fields, overlays `SIMPLY_*` env vars, validates. Throws `SfDevRcError` if malformed. |
| `sfDevRcSchema`                                                             | The base zod schema. Unknown sections pass through; extend it with `sfDevRcSchema.extend({ ... })` for your own sections.                          |
| `resolveVcsProviderKind(config, explicit?, fallback?)`                      | Flag > `vcs.provider` (env or file) > fallback (`'gitlab'`).                                                                                       |
| `resolveAlmProviderKind(config, explicit?, fallback?)`                      | Flag > `alm.provider` (env or file) > fallback (`'jira'`).                                                                                         |
| `resolveVcsSettings(config, explicit?, fallback?)`                          | Provider plus `host`/`projectId`; config values apply only when the config describes the resolved provider.                                        |
| `resolveAlmProjectKeys(config, explicit?)`                                  | Flag keys > `alm.projectKeys` (env or file) > `[]`, deduplicated.                                                                                  |
| `SFDEVRC_ENV_VARS`                                                          | The environment variable name for each base field (below).                                                                                         |
| `findSfDevRcPath(cwd?)`                                                     | The file that `loadSfDevRc` would read, if any.                                                                                                    |
| `VCS_PROVIDER_KINDS`, `ALM_PROVIDER_KINDS`                                  | The known provider names. `VcsProviderKind`/`AlmProviderKind` are derived from them.                                                               |
| `SFDEVRC_FILENAME`, `LEGACY_SFDEVRC_FILENAME`, `SfDevRcError`               | File names and the error thrown for a malformed file.                                                                                              |
| `SfDevRc`, `LoadSfDevRcOptions`, `LoadSfDevRcResult`, `ResolvedVcsSettings` | Types.                                                                                                                                             |

Legacy fields are still read, with a deprecation warning: `gitlabProjectId` → `vcs`,
`jiraProjectKey(s)` → `alm` (provider `jira`), `almProjectKey(s)` → `alm.projectKeys`. A new-style
section always wins over its legacy fields.

Each base field can also be set from the environment. Precedence is flag > environment > file >
fallback. Blank values count as unset.

| Variable                  | Field             |
| ------------------------- | ----------------- |
| `SIMPLY_VCS_PROVIDER`     | `vcs.provider`    |
| `SIMPLY_VCS_HOST`         | `vcs.host`        |
| `SIMPLY_VCS_PROJECT_ID`   | `vcs.projectId`   |
| `SIMPLY_ALM_PROVIDER`     | `alm.provider`    |
| `SIMPLY_ALM_PROJECT_KEYS` | `alm.projectKeys` |
| `SIMPLY_ALM_HOST`         | `alm.host`        |
| `SIMPLY_ALM_BASE_URL`     | `alm.baseUrl`     |
| `SIMPLY_BRANCH_REGEX`     | `branchRegex`     |

`SIMPLY_ALM_PROJECT_KEYS` is comma-separated. `alm.host` is the issue tracker's hostname; the ALM
provider builds its links from it. `alm.baseUrl` is deprecated in favor of `alm.host`. If `SIMPLY_VCS_PROVIDER` or `SIMPLY_ALM_PROVIDER`
names a different provider than the file, the file's whole section is ignored. A bad value throws
`SfDevRcError` naming the variable. Pass `env: {}` to read the file alone.

### VCS providers

A client for each source-control platform, so callers never encode one platform's API. These moved
here from `@simplysf/simply-cicd-core`, which still re-exports every name unchanged and shares the
same registry. See
[design doc 0061](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0061-project-release-create.md).

| Export                             | Description                                                                                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createVcsProvider(kind, options)` | Builds a `VcsProvider` for a registered platform (`'github'`, `'gitlab'`), given host/token options.                                                                               |
| `listVcsProviderKinds()`           | The VCS platforms currently registered.                                                                                                                                            |
| `registerVcsProvider(...)`         | Registers a custom `VcsProvider` implementation without modifying this package.                                                                                                    |
| `GitHubProvider`                   | A `VcsProvider` backed by the GitHub REST API: branches, pull requests, CI variables, and releases.                                                                                |
| `GitLabProvider`                   | A `VcsProvider` backed by `@simplysf/simply-gitlab-core`'s `GitLabClient` (retries, a 30s timeout, typed `HttpError`s with a `status`), with the same surface as `GitHubProvider`. |

`findRelease`, `createRelease`, and `setDefaultBranch` are optional `VcsProvider` members, so a provider
written before they existed still compiles. Both built-in providers implement them, so check for one
before calling it. `createRelease` needs an existing tag, since GitHub would otherwise create one from
the default branch.

`createMergeRequest` takes an optional last argument, `{ draft, removeSourceBranch }`. `draft` opens a
draft pull request on GitHub, and prefixes the title with `Draft:` on GitLab, which has no draft field
on create. `removeSourceBranch` defaults to `true` and only applies on GitLab; GitHub follows the
repository's `delete_branch_on_merge` setting.

Merging is optional too (see
[design doc 0065](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0065-happy-soup-merge-release.md)).
Both built-in providers implement these members:

- `getMergeRequest(project, iid)` and `findMergeRequests(project, source, target, 'open' | 'merged')`.
  These return `VcsMergeRequest`s, which now also carry `state`, `draft`, and `headSha` when the
  platform reports them.
- `getMergeability(project, mergeRequest)` returns `{ state: 'checking' | 'mergeable' }` or
  `{ state: 'blocked', reason }`, where `reason` is `approvals`, `checks`, `conflict`, `discussions`,
  `draft`, or `other`. GitHub reports missing reviews and missing required checks the same way, so on
  GitHub both read as `other`.
- `markMergeRequestReady(project, mergeRequest)` takes it out of draft. GitLab drops the `Draft:` title
  prefix. GitHub uses a GraphQL mutation, since REST can't do it.
- `mergeMergeRequest(project, mergeRequest, { sha, squash, removeSourceBranch })` merges. Pass `sha`
  so the platform refuses the merge if the branch has moved.

`deleteBranch(project, branchName)` is optional as well (see
[design doc 0072](https://github.com/SimplySF/simply-plugins-core/blob/main/docs/design/0072-happy-soup-branch-sync.md)).
It resolves without error when the branch is already gone. `createBranch`'s `ref` can be a branch
name or a full 40-character commit SHA on both platforms.

```ts
import { createVcsProvider, loadSfDevRc, resolveVcsSettings } from '@simplysf/simply-core';

const { config } = loadSfDevRc();
const { kind, host, projectId } = resolveVcsSettings(config);
const vcs = createVcsProvider(kind, { host, token: process.env.SIMPLY_VCS_TOKEN! });
await vcs.createRelease?.(projectId!, { tagName: 'v1.2.0.13', name: 'v1.2.0' });
```

`getMergeability` returns `checking` while the platform is still working it out after a push, so poll
until it settles. In a GitLab CI job that authenticates with `CI_JOB_TOKEN`, pass `tokenKind: 'job'` to
`createVcsProvider`. For user-facing text, use `vcs.terminology`, which says "merge request" or
"pull request" to match the platform.

Types: `VcsProvider`, `VcsProviderFactory`, `VcsProviderKind`, `VcsProviderOptions`, `VcsProject`, `VcsProjectRef`,
`VcsBranch`, `VcsCommit`, `VcsCommitLogEntry`, `VcsMergeRequest`, `VcsMergeRequestOptions`, `VcsMergeRequestState`,
`VcsMergeability`, `VcsMergeBlockReason`, `VcsMergeOptions`, `VcsMergeResult`, `VcsProjectVariable`, `VcsRelease`,
`VcsReleaseInput`, `VcsTerminology`, `VcsCiContext`.

### Collections and paths

| Export                                       | Description                                                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `chunk(items, size)`                         | Splits an array into fixed-size chunks.                                                                                                                                                                                  |
| `mapChunked(items, size, mapper)`            | Maps an async `mapper` over an array one chunk at a time, awaiting each chunk before the next.                                                                                                                           |
| `mapConcurrent(source, concurrency, mapper)` | Maps an async `mapper` over an `AsyncIterable`/`Iterable` source with a fixed-size worker pool — the next item starts as soon as a slot frees, instead of waiting for a whole chunk. Yields results in completion order. |
| `ensureDirectory(path)`                      | Creates a directory (and parents) if it doesn't already exist.                                                                                                                                                           |
| `timestampForFileName(date?)`                | A filesystem-safe `YYYYMMDD_HHMMSS` timestamp in local time, for generated output file names.                                                                                                                            |

`mapChunked` takes an array and returns its results in **input** order. It waits for each batch to finish
before starting the next. `mapConcurrent` reads any iterable lazily and keeps every slot busy, but yields
results in **completion** order. A rejection there ends the loop, so catch errors inside the mapper if
the run should continue past failures.

```ts
import { mapChunked, mapConcurrent } from '@simplysf/simply-core';

const describes = await mapChunked(objectNames, 10, (name) => connection.describe(name)); // describes[i] ↔ objectNames[i]

for await (const outcome of mapConcurrent(rows, 10, async (row) => {
  try {
    return { row, result: await connection.sobject('Account').create(row) };
  } catch (error) {
    return { row, error };
  }
})) {
  // completion order
}
```

### Running git

| Export                             | Description                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `defaultGitRunner(args, options?)` | Runs `git` without a shell and returns its stdout, trimmed unless `trim: false`. Throws a `GitError` when git fails.        |
| `executeGit(args, options?)`       | The same, but returns `{ stdout, stderr, all, exitCode }` for any exit code, for commands whose non-zero exit is an answer. |
| `GitError`                         | What a failed git command throws. Its message is git's own output, never the command line, which can hold a token.          |

Options are `cwd`, `env` (added to the process environment), and `untrustedUrl`. Set `untrustedUrl: true`
when a URL in the arguments came from someone else: git then connects over https and ssh only. Otherwise
git's own protocol rules apply. Git never waits for a password, and a command that prints more than 100 MB
is stopped. Types: `GitRunner`, `GitOptions`, `GitResult`.

```ts
import { defaultGitRunner, executeGit } from '@simplysf/simply-core';

const branch = await defaultGitRunner(['branch', '--show-current']);
const { exitCode } = await executeGit(['diff', '--quiet']); // 1 when there are changes
```

### Resilience

| Export                          | Description                                                                                                                                                                                                                                                                   |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retryWithBackoff(fn, options)` | Calls `fn`, retrying on failure up to `options.retryAttempts` more times before rethrowing the last error. Retry _n_ waits `initialDelay × backoffFactor^(n-1)` (`initialDelay` defaults to 1s). `shouldRetry` can veto a retry per error; `onRetry` fires before each delay. |
| `RetryAttemptTimeoutError`      | What an attempt fails with when it outlives `options.attemptTimeout`. It is then retried like any other failure.                                                                                                                                                              |
| `RetryWithBackoffOptions`       | Option type.                                                                                                                                                                                                                                                                  |

```ts
import { Duration } from '@salesforce/kit';
import { retryWithBackoff } from '@simplysf/simply-core';

// `fn` must return a real Promise. jsforce's query() returns a thenable `Query`, so wrap it in `async`.
const result = await retryWithBackoff(async () => connection.query('SELECT Id FROM Account LIMIT 1'), {
  retryAttempts: 3, // up to 4 calls in total; waits 1s, 2s, 4s
  backoffFactor: 2,
  attemptTimeout: Duration.seconds(30),
  shouldRetry: (error) => !(error instanceof Error && error.name === 'MALFORMED_QUERY'),
});
```

`attemptTimeout` doesn't cancel the timed-out attempt, which keeps running in the background. Only use it
for calls that are safe to repeat.

### API budget

| Export                                                        | Description                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkApiBudget(conn, plannedRequests, options)`              | Works out whether a run of `plannedRequests` API calls fits inside `options.maxUsagePercent` of the org's _remaining_ daily allocation — read from the `Sforce-Limit-Info` header when jsforce has seen one, else from `/limits`. Never throws for an unreadable allocation: `status` is `ok`, `exceeded`, or `unavailable`. |
| `apiBudgetError(result, maxUsagePercent)`                     | Builds the `SfError` to throw when a run doesn't fit, with the planned/remaining/limit/budget figures in the message.                                                                                                                                                                                                        |
| `ApiBudgetResult`, `ApiBudgetSource`, `CheckApiBudgetOptions` | Result, allocation-source (`header`/`limits-api`), and option types.                                                                                                                                                                                                                                                         |

```ts
import { apiBudgetError, checkApiBudget } from '@simplysf/simply-core';

const result = await checkApiBudget(connection, /* plannedRequests */ 500, { maxUsagePercent: 80 });
if (result.status === 'exceeded') {
  throw apiBudgetError(result, 80);
}
if (result.status === 'unavailable') {
  console.warn(`Skipping the API budget check: ${result.reason}`);
}
```

The budget is a share of the requests **remaining** today, not of the daily maximum. The `/limits`
fallback needs the "View Setup and Configuration" permission. Without it you get `unavailable`, never
an exception, so decide what that means for your command.

### Metadata manifests

| Export                                             | Description                                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readPackageManifestMembers(xmlContent, typeName)` | Reads the `<members>` of the `<types>` block named `typeName` out of a `package.xml`/`destructiveChanges.xml` document. `[]` if the type isn't present. |

### Setup pages

For the few Setup actions Salesforce exposes through no API, a browser-style session over the org's
Setup pages, opened with the connection's cached access token as the `sid` cookie (never in a URL).
See `docs/design/0042-settings-address-states.md` and `0069-installed-package-component-remove.md`.

| Export                                                                                                | Description                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openSetupSession(options)` / `SetupSession`                                                          | Opens the session and proves it reaches Setup by loading `options.probePath` (default `DEFAULT_PROBE_PATH`). `get` follows HTTP redirects and Salesforce's `redirectOnLoad()` script interstitials; `postForm` posts without following. Throws `SetupSessionError` for a login page (a token without the `web`/`full` scope) or an identity-verification step. |
| `isLoginPage(response)` / `isIdentityVerificationPage(response)` / `scriptRedirectTarget(body, base)` | The checks `SetupSession` makes, for callers that classify pages themselves.                                                                                                                                                                                                                                                                                   |
| `SetupTransportError`, `IDENTITY_VERIFICATION_MESSAGE`, `DEFAULT_PROBE_PATH`, `NEW_STATE_FORM_PATH`   | A retryable transport failure (5xx, redirect loop), the identity-check message, and the default probe page.                                                                                                                                                                                                                                                    |
| `OpenSetupSessionOptions`, `SetupResponse`                                                            | Option and response types.                                                                                                                                                                                                                                                                                                                                     |

Pass the page your feature is about to load as `probePath`. Then a user who can use the feature is never
refused because they can't open the default probe page, which belongs to the address-states feature.

```ts
import { openSetupSession } from '@simplysf/simply-core';

const session = await openSetupSession({ connection, probePath: pagePath });
const page = await session.get(pagePath);
```

## Issues

Please report any issues at https://github.com/SimplySF/simply-plugins-core/issues

## Contributing

This package is part of the [`@simplysf/simply`](https://github.com/SimplySF/simply-plugins-core) monorepo. See [CONTRIBUTING.md](CONTRIBUTING.md) for what's specific to this package, and the repo's [root CONTRIBUTING.md](https://github.com/SimplySF/simply-plugins-core/blob/main/CONTRIBUTING.md) for repo structure, setup, commit conventions, and how to submit a pull request. Please also read our [Code of Conduct](https://github.com/SimplySF/simply-plugins-core/blob/main/CODE_OF_CONDUCT.md).

## License

Licensed under the [Apache-2.0](https://raw.githubusercontent.com/SimplySF/simply-plugins-core/main/LICENSE.txt) license.
