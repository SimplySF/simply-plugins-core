---
title: simply-core
description: How to use @simplysf/simply-core — querying, bulk export, CSV, concurrency, retries, config files, and VCS providers.
---

The everyday helpers behind every SimplySF plugin: querying and exporting records, writing CSV,
bounding concurrency, retrying, reading project and config files, and talking to GitHub or GitLab.
This page shows how to use each one and what to watch out for. Full signatures and types are in the
[API reference](/api/simply-core/readme/).

```sh
npm install @simplysf/simply-core
```

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                         | Use                                                                        |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Loop over any SOQL query, small or huge, as JavaScript values        | [`queryTyped`](#querying-records)                                          |
| Loop over any SOQL query as CSV text                                 | [`queryRecords`](#querying-records-as-csv-text)                            |
| Write records to a CSV file                                          | [`writeRecordsToCsvFile`](#exporting-to-csv)                               |
| Filter a query on a long list of IDs or names                        | [`chunkedInQuery`](#filtering-on-a-long-list-of-values)                    |
| Run async work over many items, a few at a time                      | [`mapConcurrent`](#running-work-in-batches)                                |
| Retry a flaky call, waiting longer each time                         | [`retryWithBackoff`](#retrying-a-flaky-call)                               |
| Check that a run fits in the org's remaining daily API requests      | [`checkApiBudget`](#checking-the-daily-api-budget)                         |
| Work with branches, merge requests, and releases on GitHub or GitLab | [`createVcsProvider`](#talking-to-github-or-gitlab)                        |
| Log in to an org with a Connected App's client credentials           | [`authenticateClientCredentials`](#authenticating-with-client-credentials) |

### More helpers

| You want to…                                                   | Use                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------- |
| Write CSV rows one at a time, or to several files              | [`createCsvFileWriter`](#exporting-to-csv)                        |
| Read a CSV file's rows, one at a time                          | [`readCsvRecords`](#reading-a-csv-file)                           |
| Get the raw Bulk API v2 CSV, or write it straight to disk      | [`streamBulkQuery(ToFile)`](#raw-bulk-api-v2-export)              |
| Put user input inside a SOQL string literal                    | [`escapeSoqlLiteral`](#escaping-soql-string-literals)             |
| Run async work over an array, N at a time, keeping input order | [`mapChunked`](#running-work-in-batches)                          |
| Read `sfdx-project.json` or a plugin setting inside it         | [`readSfdxProject`, `getPluginConfig`](#reading-sfdx-projectjson) |
| Load and validate your own JSON config file                    | [`loadJsonConfig`](#loading-a-json-config-file)                   |
| Read the shared `.sfdevrc.json` (VCS, ALM, branch regex)       | [`loadSfDevRc`](#reading-sfdevrcjson)                             |

## Getting a `Connection`

Most helpers take an authenticated `@salesforce/core` `Connection`. For an org you've already
logged in to with `sf`, resolve it by alias or username:

```ts
import { Org } from '@salesforce/core';

const org = await Org.create({ aliasOrUsername: 'my-org' });
const connection = org.getConnection();
```

Inside an oclif command built on `@salesforce/sf-plugins-core`, use the `Org` from your
`--target-org` flag instead. To log in to an org through a Connected App's Client Credentials flow,
see [Authenticating with Client Credentials](#authenticating-with-client-credentials).

## Querying records

`queryTyped` runs any SOQL query and yields the results as an async iterable, so you can loop over a
million rows without holding them in memory. Values are JavaScript values, the same whichever API ran
the query:

```ts
import { queryTyped } from '@simplysf/simply-core';

type Account = { Id: string; Name: string; AnnualRevenue: number | null; Owner: { Name: string } | null };

const soql = 'SELECT Id, Name, AnnualRevenue, Owner.Name FROM Account';
for await (const account of queryTyped<Account>(connection, soql)) {
  console.log(account.Name, account.AnnualRevenue ?? 0, account.Owner?.Name);
}
```

- **Checkboxes are booleans, and number, currency, and percent fields are numbers.**
- **An empty field is `null`,** never `''`.
- **Datetimes are ISO text in UTC,** such as `'2024-01-31T09:30:00.000Z'`. Dates are `'2024-01-31'`. Every
  other type is text.
- **Parents are nested.** `Owner` is `null` when every field you selected from it is null.
- **History values are the exception.** `OldValue` and `NewValue` on a history object have no fixed type, so
  they are REST's own value over REST, and text over Bulk API 2.0.
- **The type parameter is your claim.** It isn't checked against the org.

`api` picks the API: `auto` (the default), `rest`, or `bulk2`. `auto` counts the rows first, which is one
extra API request, then uses REST up to `bulkThreshold` rows (default 2,000) and Bulk API 2.0 above
that. It also uses REST for anything Bulk API 2.0 can't run or return as a typed value, such as aggregates, child
subqueries, and compound addresses. With `bulk2`, those fail with `BulkQueryNotSupportedError`.

Bulk API 2.0 returns only text, so `queryTyped` describes each object in the query to learn its field
types, once per connection. The other options are the same as `queryRecords`'s, below.

## Querying records as CSV text

`queryRecords` is the CSV form of `queryTyped`: every value is text, ready for a CSV file. It streams
in the same way, and picks the transport for you: up to `bulkThreshold`
rows (default 2,000) it uses the REST API, and above that Bulk API v2.

```ts
import { queryRecords } from '@simplysf/simply-core';

for await (const record of queryRecords(connection, 'SELECT Id, Name, AnnualRevenue, Owner.Name FROM Account')) {
  const revenue = record.AnnualRevenue === '' ? undefined : Number(record.AnnualRevenue);
  console.log(record.Id, record.Name, record['Owner.Name'], revenue);
}
```

Every record has the same shape whichever API was used. That shape is the one Bulk API v2's CSV uses,
which surprises people used to `connection.query()`. If you want values to work with, use
`queryTyped` instead:

- **Every value is a string.** Numbers, booleans, and dates arrive as text (`'true'`, `'1500000'`),
  so convert them yourself.
- **`null` becomes `''`.** You can't tell an empty string from a null field.
- **Relationship fields are flat, dot-joined keys.** Read `record['Owner.Name']`, not
  `record.Owner.Name`. There is no `attributes` property.

Options:

```ts
queryRecords(connection, soql, {
  scanAll: true, // include deleted and archived records (queryAll)
  bulkThreshold: 10_000, // stay on REST until the result is bigger than this
  pollInterval: 2_000, // Bulk API v2 only: poll the job every 2s (default 5s)
  pollTimeout: 60 * 60 * 1000, // Bulk API v2 only: give up after 1h (default 30 minutes)
});
```

:::note
Before it fetches anything, `queryRecords` runs a `SELECT COUNT()` version of your query to decide
which API to use. That's one extra API request per call. Queries Bulk API v2 can't run (aggregates,
`GROUP BY`, `OFFSET`, `TYPEOF`, child subqueries) skip it and use REST. It's not usable for Tooling API objects, since Bulk API v2 can't
query them. Use `connection.tooling.query()` or [`chunkedInQuery`](#filtering-on-a-long-list-of-values)
with `tooling: true` instead.
:::

## Exporting to CSV

To send a query straight to a file, pass `queryRecords` to `writeRecordsToCsvFile`. It wires up
backpressure and error handling in one `stream.pipeline()`, and resolves with the row count:

```ts
import { queryRecords, writeRecordsToCsvFile } from '@simplysf/simply-core';

const { recordCount } = await writeRecordsToCsvFile(
  queryRecords(connection, 'SELECT Id, Name, Owner.Name FROM Account'),
  './accounts.csv',
  ['Id', 'Name', 'Owner.Name'],
);
console.log(`Wrote ${recordCount} accounts`);
```

The `columns` array sets the header row and the column order, and only those keys are written. To
reshape records on the way through, put an async generator between the query and the writer:

```ts
async function* withDomain(records: AsyncIterable<Record<string, string>>) {
  for await (const record of records) {
    yield { ...record, Domain: new URL(record.Website || 'https://none').hostname };
  }
}

await writeRecordsToCsvFile(
  withDomain(queryRecords(connection, 'SELECT Id, Website FROM Account')),
  './account-domains.csv',
  ['Id', 'Website', 'Domain'],
);
```

`writeRecordsToCsvFile` needs an `AsyncIterable`. To write an array you already have, use `Readable.from(rows)`
from `node:stream`, which is one.

When each record might go to a different file, or several tasks write at once, open writers with
`createCsvFileWriter` and call `write()` yourself. `await` each `write()` so a fast producer slows
down to match the disk, and always call `end()`, which flushes and closes the file:

```ts
import { createCsvFileWriter, queryRecords } from '@simplysf/simply-core';

const active = createCsvFileWriter('./active-users.csv', ['Id', 'Username']);
const inactive = createCsvFileWriter('./inactive-users.csv', ['Id', 'Username']);

try {
  for await (const user of queryRecords(connection, 'SELECT Id, Username, IsActive FROM User')) {
    await (user.IsActive === 'true' ? active : inactive).write(user);
  }
} finally {
  await Promise.all([active.end(), inactive.end()]);
}
```

Boolean values are written as `true`/`false`, not `1`/`''` as `csv-stringify` writes them by default.

## Reading a CSV file

`readCsvRecords` streams a CSV file's rows as records keyed by the header row, so a large file isn't loaded into
memory. Every value is text. A byte-order mark is stripped, and line endings are detected:

```ts
import { readCsvRecords } from '@simplysf/simply-core';

for await (const row of readCsvRecords('./contacts.tsv', { columnDelimiter: 'TAB' })) {
  console.log(row.Email);
}
```

To load a CSV into an org, you don't need this: pass the file's path to
[`importRecords`](/guides/simply-data-core/#importing-records-with-a-choice-of-api).

## Raw Bulk API v2 export

`streamBulkQuery` always uses Bulk API v2 and hands you its CSV as one Node `Readable`, with the
repeated header row on each result page already removed. Reach for it over `queryRecords` when you
want the CSV bytes themselves rather than parsed records, or when you know the result is large and
want to skip the `COUNT()` request.

`streamBulkQueryToFile` is the "just save it" version:

```ts
import { streamBulkQueryToFile } from '@simplysf/simply-core';

const { jobId, numberRecordsProcessed } = await streamBulkQueryToFile(
  connection,
  'SELECT Id, Name FROM Account',
  './accounts.csv',
  { scanAll: true },
);
```

With `streamBulkQuery`, the job has already finished when the promise resolves, so
`numberRecordsProcessed` is known before you read any data. Pages are fetched only as you consume
`stream`, so be sure to consume or destroy it:

```ts
import { parse } from 'csv-parse';
import { streamBulkQuery } from '@simplysf/simply-core';

const { numberRecordsProcessed, stream } = await streamBulkQuery(connection, 'SELECT Id, Name FROM Account');
console.log(`Reading ${numberRecordsProcessed} accounts`);

for await (const record of stream.pipe(parse({ columns: true })) as AsyncIterable<Record<string, string>>) {
  console.log(record.Id, record.Name);
}
```

Why not jsforce's own `connection.bulk2.query()`? It buffers each result page fully in memory
before you can read it. These helpers fetch result pages directly and stream them.

## Filtering on a long list of values

A SOQL statement is capped at 100,000 characters, so `WHERE Id IN (...)` with thousands of values has
to be split. `chunkedInQuery` does that: it runs your query once per chunk, then returns all the
records in one array.

```ts
import { chunkedInQuery } from '@simplysf/simply-core';

type Contact = { Id: string; Email: string; AccountId: string };

const contacts = await chunkedInQuery<Contact>(
  connection,
  accountIds, // raw values: no quotes, no escaping
  (inClause) => `SELECT Id, Email, AccountId FROM Contact WHERE AccountId IN (${inClause})`,
  { chunkSize: 300 },
);
```

Things to know:

- **Pass values raw.** Each one is escaped and wrapped in single quotes for you. Quoting them yourself
  produces `''001...''`.
- **Choose `chunkSize` from the length of the values.** 18-character IDs fit a few hundred to a chunk.
  Long API names or wide `SELECT` lists need fewer.
- **Chunks run one after another**, not in parallel, so a run of N chunks costs N queries' time.
- **Records come back typed as `T`, but unchecked.** They're the raw REST shape: values keep their
  JSON types, and relationships are nested objects, not the flat strings `queryRecords` gives you.
- **`tooling: true`** queries the Tooling API.
- **`tolerateFailure: true`** skips any chunk whose query fails, so you may get a partial result with no
  error. Use it only for optional enrichment, such as a query on an object that some orgs don't have.

## Escaping SOQL string literals

`escapeSoqlLiteral` escapes backslashes and single quotes so a value is safe _inside_ a quoted SOQL
string. You still write the quotes:

```ts
import { escapeSoqlLiteral } from '@simplysf/simply-core';

const soql = `SELECT Id FROM Account WHERE Name = '${escapeSoqlLiteral(userInput)}'`;
// userInput "O'Brien & Sons" → WHERE Name = 'O\'Brien & Sons'
```

It doesn't escape the `LIKE` wildcards `%` and `_`. To match user input literally in a `LIKE`,
escape them too, _after_ `escapeSoqlLiteral`:

```ts
const literal = escapeSoqlLiteral(searchTerm).replaceAll('%', '\\%').replaceAll('_', '\\_');
const soql = `SELECT Id FROM Account WHERE Name LIKE '%${literal}%'`;
```

## Running work in batches

Three helpers, depending on what you start from and whether order matters:

|                | `chunk`            | `mapChunked`                | `mapConcurrent`                       |
| -------------- | ------------------ | --------------------------- | ------------------------------------- |
| Input          | array              | array                       | any iterable or async iterable        |
| Does the work? | no, it only splits | yes, `size` items at a time | yes, up to `concurrency` at a time    |
| Output order   | input order        | input order                 | **completion order**                  |
| Scheduling     | n/a                | waits for the whole batch   | starts the next item as a slot frees  |
| A rejection…   | n/a                | rejects the call            | ends the loop, so catch in the mapper |

`chunk` splits an array into arrays of at most `size` items. Use it when the API you're calling takes a
batch, like a delete of up to 200 IDs:

```ts
import { chunk } from '@simplysf/simply-core';

for (const batch of chunk(recordIds, 200)) {
  await connection.sobject('Account').destroy(batch);
}
```

`mapChunked` calls an async function on every item, `size` at a time, and returns the results in input
order. It's the simplest way to avoid firing hundreds of requests at once:

```ts
import { mapChunked } from '@simplysf/simply-core';

const describes = await mapChunked(objectNames, 10, (name) => connection.describe(name));
// describes[i] is the describe of objectNames[i]
```

`mapConcurrent` reads its source lazily and keeps up to `concurrency` calls in flight at all times. Use
it for large or streamed input, or when items take uneven time. It yields results as they finish, not
in input order. A rejected mapper stops the loop, so to keep going past failures, catch inside the
mapper and return a result that records them:

```ts
import fs from 'node:fs';
import { parse } from 'csv-parse';
import { mapConcurrent } from '@simplysf/simply-core';

type Outcome = { name: string; id?: string; error?: string };

const rows = fs.createReadStream('./accounts.csv').pipe(parse({ columns: true })) as AsyncIterable<{ Name: string }>;

const failures: Outcome[] = [];
for await (const outcome of mapConcurrent(rows, 10, async (row): Promise<Outcome> => {
  try {
    const result = await connection.sobject('Account').create({ Name: row.Name });
    return result.success ? { name: row.Name, id: result.id } : { name: row.Name, error: 'create failed' };
  } catch (error) {
    return { name: row.Name, error: (error as Error).message };
  }
})) {
  if (outcome.error) failures.push(outcome);
}
```

All three throw if `size` or `concurrency` isn't a positive integer.

## Retrying a flaky call

`retryWithBackoff` calls a function, and if it rejects, waits and tries again, up to
`retryAttempts` more times, before throwing the last error.

```ts
import { Duration } from '@salesforce/kit';
import { retryWithBackoff } from '@simplysf/simply-core';

const NON_RETRYABLE = new Set(['MALFORMED_QUERY', 'INVALID_FIELD', 'INVALID_TYPE']);

const result = await retryWithBackoff(async () => connection.query('SELECT Id FROM Account LIMIT 1'), {
  retryAttempts: 3, // up to 4 calls in total
  backoffFactor: 2, // waits 1s, 2s, 4s
  initialDelay: Duration.seconds(1), // the default
  attemptTimeout: Duration.seconds(30), // an attempt that hangs this long counts as a failure
  shouldRetry: (error) => !(error instanceof Error && NON_RETRYABLE.has(error.name)),
  onRetry: (error, attempt, delay) =>
    console.warn(`Attempt ${attempt} failed (${(error as Error).message}); retrying in ${delay.seconds}s`),
});
```

`fn` must return a real `Promise`. jsforce's `connection.query()` returns a `Query`, which is only
promise-like, so wrap it in an `async` arrow function as above. Without the wrapper it fails to compile.

How the options work:

- **`retryAttempts`** counts retries, not calls. `0` means one call with no retry.
- **The wait before retry _n_** is `initialDelay × backoffFactor^(n-1)`. With the defaults above,
  that's 1s, 2s, then 4s. `backoffFactor: 1` gives a fixed delay.
- **`shouldRetry`** gets each error, and returning `false` rethrows it at once. Use it so a mistake
  that will never succeed, like a bad field name, fails fast. By default every error is retried.
- **`attemptTimeout`** makes an attempt that hasn't settled in time fail with a
  `RetryAttemptTimeoutError` (exported). That attempt is **not cancelled**: it keeps running in the
  background. Only use `attemptTimeout` for calls that are safe to repeat, such as reads or
  idempotent writes.

## Checking the daily API budget

Before a run that will make many API requests, check that it fits within a share of the org's
**remaining** daily allocation, rather than finding out halfway through:

```ts
import { apiBudgetError, checkApiBudget } from '@simplysf/simply-core';

const maxUsagePercent = 80;
const plannedRequests = Math.ceil(recordIds.length / 200); // e.g. one request per batch of 200

const budget = await checkApiBudget(connection, plannedRequests, { maxUsagePercent });

switch (budget.status) {
  case 'exceeded':
    throw apiBudgetError(budget, maxUsagePercent);
  case 'unavailable':
    console.warn(`Couldn't read the org's API usage (${budget.reason}); continuing without a budget check.`);
    break;
  case 'ok':
    console.log(
      `${budget.plannedRequests} of ${budget.budget} budgeted requests (${budget.remaining} remaining today)`,
    );
}
```

- The budget is `maxUsagePercent` of what's **left** today, not of the daily maximum, so an org that's
  nearly out gets a smaller budget.
- If the connection has already made a request, the figures come free from that response's
  `Sforce-Limit-Info` header. Otherwise the check calls `/limits`. That costs one request (added to
  `plannedRequests`) and needs the "View Setup and Configuration" permission.
- It never throws. If neither source can be read, `status` is `'unavailable'` and you decide what to
  do. The error from `apiBudgetError` mentions a `--max-api-usage` flag, the convention the SimplySF
  plugins use.

## Reading `sfdx-project.json`

```ts
import { getDefaultPackageDirectory, getPluginConfig, readSfdxProject } from '@simplysf/simply-core';

const project = await readSfdxProject(); // defaults to process.cwd()
const defaultDir = getDefaultPackageDirectory(project); // undefined if none is marked default
console.log(defaultDir?.path, defaultDir?.package, defaultDir?.versionNumber);

// Plugin settings conventionally live under `plugins.<name>`.
const ignored = getPluginConfig<string[]>(project, 'plugins.simply.dependencies.ignore') ?? [];
```

`readSfdxProject` checks only that `packageDirectories` is an array. It throws an error with
`code: 'ENOENT'` when the file is missing, a `SyntaxError` naming the file for bad JSON, and an
`SfError` when `packageDirectories` is missing. To treat "not in a project" as normal:

```ts
const project = await readSfdxProject().catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});
```

`getPluginConfig` returns `undefined` if any step in the path is missing. It doesn't validate: the
`<T>` you pass is an assertion, so check the value if the file might be hand-edited.

## Loading a JSON config file

`loadJsonConfig` (and `loadJsonConfigSync`) reads a JSON file and validates it with any schema that
has `safeParse`, which includes any zod schema. A schema failure is **returned**, not thrown, so you can
report it in your own error message:

```ts
import { z } from 'zod';
import { loadJsonConfig } from '@simplysf/simply-core';

const DeduplicateConfig = z.object({
  sobject: z.string(),
  matchFields: z.array(z.string()).min(1),
});

const result = await loadJsonConfig(flags.config, DeduplicateConfig);
if (!result.success) {
  throw new Error(`Invalid config file ${flags.config}:\n${result.message}`);
}
const config = result.data; // typed as z.infer<typeof DeduplicateConfig>
```

A missing file or invalid JSON still **throws** (`ENOENT` or `SyntaxError`). Use `parseJsonConfig` when you
already have the JSON text.

## Reading `.sfdevrc.json`

`.sfdevrc.json` is the project config file the SimplySF plugins share. `loadSfDevRc` reads it from
the current directory (it doesn't search parent directories), applies `SIMPLY_*` environment
variables on top, and validates the shared fields (`vcs`, `alm`, `branchRegex`):

```json
{
  "vcs": { "provider": "gitlab", "host": "gitlab.example.com", "projectId": "12345" },
  "alm": { "provider": "jira", "projectKeys": ["ABC"], "host": "example.atlassian.net" },
  "branchRegex": "^(feature|bugfix)/ABC-\\d+"
}
```

Then the `resolve*` helpers combine it with your command's flags. The flag wins, then the environment,
then the file, then a fallback:

```ts
import {
  loadSfDevRc,
  resolveAlmProjectKeys,
  resolveAlmProviderKind,
  resolveVcsSettings,
  SfDevRcError,
} from '@simplysf/simply-core';

let config;
try {
  ({ config } = loadSfDevRc());
} catch (error) {
  if (error instanceof SfDevRcError) {
    // error.message lists each bad field; error.filePath is undefined when an env var was the problem
    throw new Error(error.message);
  }
  throw error;
}

const vcs = resolveVcsSettings(config, { provider: flags['vcs-provider'], projectId: flags['project-id'] });
const almKind = resolveAlmProviderKind(config, flags['alm-provider']); // falls back to 'jira'
const projectKeys = resolveAlmProjectKeys(config, flags['project-key']); // [] when none are set
```

`resolveVcsSettings` only uses the file's `host` and `projectId` when the file describes the
provider that was chosen. So `--vcs-provider github` never picks up a GitLab host from the file.

### Adding your own section

Unknown top-level keys pass validation untouched, so one plugin's section never breaks another's.
To validate your own, extend the base schema:

```ts
import { z } from 'zod';
import { loadSfDevRc, sfDevRcSchema } from '@simplysf/simply-core';

const schema = sfDevRcSchema.extend({
  setup: z.object({ include: z.array(z.string()).optional(), exclude: z.array(z.string()).optional() }).optional(),
});

const { config, path } = loadSfDevRc({ schema });
config.setup?.include; // typed
// path: the file that was read, or undefined when there's no file
```

### Environment variables

A CI pipeline can override a setting per job without editing the committed file:

```sh
SIMPLY_ALM_PROVIDER=jira SIMPLY_ALM_PROJECT_KEYS=ABC,DEF sf simply cicd notify project
```

| Variable                  | Field             | Notes                    |
| ------------------------- | ----------------- | ------------------------ |
| `SIMPLY_VCS_PROVIDER`     | `vcs.provider`    |                          |
| `SIMPLY_VCS_HOST`         | `vcs.host`        |                          |
| `SIMPLY_VCS_PROJECT_ID`   | `vcs.projectId`   |                          |
| `SIMPLY_ALM_PROVIDER`     | `alm.provider`    |                          |
| `SIMPLY_ALM_PROJECT_KEYS` | `alm.projectKeys` | Comma-separated          |
| `SIMPLY_ALM_HOST`         | `alm.host`        |                          |
| `SIMPLY_ALM_BASE_URL`     | `alm.baseUrl`     | Deprecated; use the host |
| `SIMPLY_BRANCH_REGEX`     | `branchRegex`     |                          |

- Blank values count as unset.
- If a variable names a different provider than the file, the file's whole `vcs` or `alm` section is
  ignored, since its host and keys belong to the other platform.
- Don't give your command's flags an oclif `env:` for these variables: the `resolve*` helpers
  already apply them, below the flag.
- In tests, pass `env: {}` to read the file alone, and `cwd` to point at a fixture directory.

Older files still load, with a deprecation warning: `gitlabProjectId` becomes `vcs`,
`jiraProjectKey(s)` becomes `alm` (provider `jira`), and `almProjectKey(s)` becomes `alm.projectKeys`. So does
a file named `.sfdevrc`. A new-style section always wins over its legacy fields.

## Talking to GitHub or GitLab

`createVcsProvider` returns a `VcsProvider` with the same methods on both platforms, so a command never
has to know which one it's talking to. Combine it with `resolveVcsSettings` from the previous section:

```ts
import { createVcsProvider, loadSfDevRc, resolveVcsSettings } from '@simplysf/simply-core';

const { config } = loadSfDevRc();
const { kind, host, projectId } = resolveVcsSettings(config, { provider: flags['vcs-provider'] });
if (!projectId) throw new Error('Set vcs.projectId in .sfdevrc.json or pass --project-id.');

const vcs = createVcsProvider(kind, { host, token: process.env.SIMPLY_VCS_TOKEN! });
```

- **Project references** are whatever the platform uses: GitLab's numeric project ID, or GitHub's
  `owner/repo`. Any `VcsProject` returned by `listProjects` also works.
- **In a GitLab CI job** using `CI_JOB_TOKEN`, pass `tokenKind: 'job'` so the right auth header is
  sent. GitHub ignores `tokenKind`.
- **For user-facing text**, use `vcs.terminology`: `changeRequest` is "merge request" on GitLab
  and "pull request" on GitHub.

### Branches and merge requests

```ts
const branch = 'release/2026-10-19';
if (!(await vcs.branchExists(projectId, branch))) {
  await vcs.createBranch(projectId, branch, 'main'); // a branch name or a full 40-character SHA
}

const existing = await vcs.findOpenMergeRequest(projectId, branch, 'environment/production');
const mergeRequest =
  existing ??
  (await vcs.createMergeRequest(projectId, branch, 'environment/production', 'Release 2026-10-19', '', undefined, {
    draft: true, // GitHub: a draft PR. GitLab: a "Draft:" title prefix.
    removeSourceBranch: false, // GitLab only; GitHub follows the repo's delete_branch_on_merge
  }));

console.log(`${vcs.terminology.changeRequestShort} ${mergeRequest.iid}: ${mergeRequest.webUrl}`); // "MR 17: …" / "PR 17: …"
```

### Optional members

Releases, default branches, merging, and `deleteBranch` are **optional** methods. Both built-in providers
implement them, but a provider registered by a third party may not, so check before calling:

```ts
if (!vcs.createRelease) throw new Error(`The ${vcs.kind} provider can't create releases.`);

// The tag must already exist; GitHub would otherwise create it from the default branch.
if (!(await vcs.findRelease?.(projectId, 'v1.2.0.13'))) {
  await vcs.createRelease(projectId, { tagName: 'v1.2.0.13', name: 'v1.2.0' });
}
```

### Merging safely

After every push, the platform takes a moment to work out whether a merge request can merge. Until it
has, `getMergeability` returns `'checking'`, so poll. Then pass the `headSha` you checked to
`mergeMergeRequest`, so the platform refuses the merge if someone pushed in the meantime:

```ts
if (!vcs.getMergeRequest || !vcs.getMergeability || !vcs.mergeMergeRequest) {
  throw new Error(`The ${vcs.kind} provider can't merge.`);
}

let mergeRequest = await vcs.getMergeRequest(projectId, 42);
if (mergeRequest.draft && vcs.markMergeRequestReady) {
  mergeRequest = await vcs.markMergeRequestReady(projectId, mergeRequest);
}

let mergeability = await vcs.getMergeability(projectId, mergeRequest);
for (let attempt = 0; mergeability.state === 'checking' && attempt < 10; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  mergeability = await vcs.getMergeability(projectId, mergeRequest);
}

if (mergeability.state !== 'mergeable') {
  const reason = mergeability.state === 'blocked' ? mergeability.reason : 'still checking';
  throw new Error(
    `Can't merge ${vcs.terminology.changeRequestShort} ${mergeRequest.iid}: ${reason} (${mergeability.detail})`,
  );
}

const { mergeCommitSha } = await vcs.mergeMergeRequest(projectId, mergeRequest, { sha: mergeRequest.headSha });
```

A `blocked` reason is `approvals`, `checks`, `conflict`, `discussions`, `draft`, or `other`. GitHub reports
missing reviews and missing required checks the same way, so on GitHub both read as `other`. The
platform's own wording is in `detail`.

### Adding a platform

`registerVcsProvider(kind, factory)` adds or replaces a provider without changing this package.
`createVcsProvider` then builds it like a built-in one, and `listVcsProviderKinds()` includes it (for
example, in a flag's `options`).

## Authenticating with Client Credentials

The Salesforce CLI can't log in with the OAuth 2.0 Client Credentials flow. `authenticateClientCredentials`
does, and saves the result to the CLI's auth store like `sf org login jwt` would, so the alias works with
`--target-org` everywhere afterwards:

```ts
import { authenticateClientCredentials } from '@simplysf/simply-core';

const { username, orgId, instanceUrl } = await authenticateClientCredentials({
  loginUrl: 'https://my-org.my.salesforce.com', // the org's My Domain URL, not login.salesforce.com
  consumerKey: process.env.SF_CONSUMER_KEY!,
  consumerSecretFile: './consumer-secret.txt', // or consumerSecret: '...', but not both
  alias: 'ci-org',
  setDefault: true,
});
```

- The Connected App's OAuth scopes must include `api` and `id` (or `openid`). Without them the username
  and org ID can't be looked up.
- Every request runs as the Connected App's configured "Run As" user, whoever started the process.
- The login isn't renewed when its access token expires, because the consumer secret isn't stored. Call the
  function again to get a new token.
- If that user was already logged in another way, such as with JWT, this login replaces those credentials
  and keeps the user's aliases.
- It throws `SfError` `InvalidClientCredentialsSecretError` unless exactly one of `consumerSecret` and
  `consumerSecretFile` is given, and `ClientCredentialsAuthError` if Salesforce rejects the credentials.

## Package IDs

The predicates check an ID's three-character prefix, so you can tell what kind of package ID a user
passed in:

```ts
import { isPackage2Id, isPackage2VersionId, isSubscriberPackageVersionId } from '@simplysf/simply-core';

if (isSubscriberPackageVersionId(input)) {
  // 04t…: installable version, use it directly
} else if (isPackage2VersionId(input)) {
  // 05i…: Dev Hub version record, look up its SubscriberPackageVersionId
} else if (isPackage2Id(input)) {
  // 0Ho…: the package itself, pick a version
} else {
  // probably an alias: resolve it from sfdx-project.json's packageAliases
}
```

They only check the prefix: `isPackage2Id('0HoNotReallyAnId')` is `true`.

## Finding which package owns metadata

Tooling API reports a component's owner in two places, so there are two lookups:

```ts
import {
  LOCAL_PACKAGE_LABEL,
  resolvePackageNamesByApiName,
  resolvePackageNamesBySubjectId,
} from '@simplysf/simply-core';

// Managed packages and standard objects, via EntityDefinition.Publisher.
const byObject = await resolvePackageNamesByApiName(connection, ['Account', 'ns__Invoice__c'], {
  chunkSize: 200,
  fallbackLabel: 'Standard', // used for objects with no publisher at all
});

// Unlocked (2GP) packages, via Package2Member. Keys are 15-character IDs.
const byId = await resolvePackageNamesBySubjectId(connection, componentIds, {
  chunkSize: 200,
  tolerateFailure: true, // Package2Member doesn't exist in orgs that never had a 2GP package
});

for (const id of componentIds) {
  console.log(id, byId.get(id.substring(0, 15)) ?? LOCAL_PACKAGE_LABEL);
}
```

`resolvePackageNamesBySubjectId` leaves out components that aren't in any package, so you choose the
label for them. Unpackaged custom metadata shows its publisher as `<local>` (`LOCAL_PUBLISHER_NAME`),
which `normalizePublisherName` turns into `LOCAL_PACKAGE_LABEL` ("Local (Unpackaged)").

## Reading a `package.xml` or `destructiveChanges.xml`

```ts
import fs from 'node:fs/promises';
import { readPackageManifestMembers } from '@simplysf/simply-core';

const xml = await fs.readFile('./manifest/destructiveChanges.xml', 'utf8');
const flowsToDelete = readPackageManifestMembers(xml, 'Flow'); // [] if there's no <types> for Flow
```

## Automating a Setup page

A few Setup actions have no API at all. `openSetupSession` opens a browser-like session on the org's
Setup pages, using the connection's access token as the session cookie, never in a URL. It follows
redirects, and Salesforce's script redirects, like a browser:

```ts
import { openSetupSession } from '@simplysf/simply-core';

// The classic (non-Lightning) Setup page your feature drives, relative to the instance URL.
const pagePath = setupPagePath;

// Probe with that same page, so a user who can use your feature is never refused over another page.
const session = await openSetupSession({ connection, probePath: pagePath });

const page = await session.get(pagePath); // { status, url, body }: parse the form out of page.body
const response = await session.postForm(formActionUrl, formFields); // Array<[name, value]>; names may repeat
// postForm doesn't follow redirects: a Visualforce postback signals success through response.location
```

- `openSetupSession` throws `SfError` `SetupSessionError` if Setup answers with a login page (usually
  a token without the `web` or `full` OAuth scope, so log in again with `sf org login web`) or an
  identity-verification step, which only a person in a browser can complete.
- Always pass a `probePath`. The default is the "new state" page from the address-states feature
  (`DEFAULT_PROBE_PATH`), which has nothing to do with your page.
- A 5xx or a redirect loop throws `SetupTransportError`, which is safe to retry with
  [`retryWithBackoff`](#retrying-a-flaky-call).

## Output files and directories

```ts
import path from 'node:path';
import { ensureDirectory, timestampForFileName } from '@simplysf/simply-core';

const outputDir = ensureDirectory(flags['output-dir'] ?? './output'); // created if missing, then returned
const csvPath = path.join(outputDir, `accounts_${timestampForFileName()}.csv`); // accounts_20261204_142530.csv
```

`timestampForFileName` uses the local time zone on purpose, so the name matches the clock of whoever
ran the command.
