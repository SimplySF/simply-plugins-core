---
title: simply-apex-core
description: The primary functions of @simplysf/simply-apex-core, with worked examples.
---

Run anonymous Apex and Apex tests, build test suites, and manage debug logs. Full signatures and types are in the
[API reference](/api/simply-apex-core/readme/).

```sh
npm install @simplysf/simply-apex-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection` — see
[Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                            | Use                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Run a file of anonymous Apex                            | [`executeApex`](#executing-anonymous-apex)                                                             |
| Run Apex tests and save JUnit, JSON, and coverage files | [`runApexTestsWithResults`](#running-apex-tests)                                                       |
| Build a test suite from the test classes in your source | [`generateApexTestSuite`](#generating-an-apex-test-suite-from-source)                                  |
| Turn on debug logs for a user                           | [`setupApexTrace`](#setting-up-a-trace-flag)                                                           |
| Keep noisy classes out of debug logs                    | [`silenceApexClasses`](#silencing-noisy-framework-classes-in-debug-logs)                               |
| Find and delete debug logs                              | [`queryApexLogIdsViaRest`](#purging-debug-logs), [`deleteApexLogsViaCollections`](#purging-debug-logs) |

## Executing anonymous Apex

```ts
import { executeApex } from '@simplysf/simply-apex-core';

const result = await executeApex(connection, './scripts/apex/backfill.apex');
console.log(result.logs);
```

Apex that doesn't compile, or that throws, makes `executeApex` throw an `ApexExecuteError`. Its `result` has
the logs, line number, and message.

## Running Apex tests

`runApexTestsWithResults` runs tests and saves the same result files as `sf apex test run`: JSON, JUnit XML,
and code coverage.

```ts
import { Duration } from '@salesforce/kit';
import { runApexTestsWithResults } from '@simplysf/simply-apex-core';

const run = await runApexTestsWithResults({
  connection,
  testLevel: 'RunLocalTests', // or pass `suiteNames` to run test suites
  wait: Duration.minutes(60),
  outputDir: './test-results',
});

if (!run.completed) throw new Error(`Test run ${run.testRunId} is still going.`);
if (run.outcome !== 'Passed') process.exitCode = 1;
```

Failing tests don't throw, so check `outcome`. If the run outlasts `wait`, `completed` is `false`.

## Generating an Apex test suite from source

```ts
import { generateApexTestSuite } from '@simplysf/simply-apex-core';

const result = await generateApexTestSuite(['force-app'], 'force-app/main/default/testSuites', 'AllTests');
```

## Setting up a trace flag

```ts
import { setupApexTrace } from '@simplysf/simply-apex-core';

const trace = await setupApexTrace(connection, {
  logLevel: 'ReplayDebuggerLevels',
});
```

## Silencing noisy framework classes in debug logs

```ts
import { silenceApexClasses, FFLIB_CLASSES, AT4DX_CLASSES } from '@simplysf/simply-apex-core';

const outcome = await silenceApexClasses(connection, [...FFLIB_CLASSES, ...AT4DX_CLASSES]);
```

## Purging debug logs

```ts
import { queryApexLogIdsViaRest, deleteApexLogsViaCollections } from '@simplysf/simply-apex-core';

const logIds = await queryApexLogIdsViaRest(connection, 'SELECT Id FROM ApexLog');

const results = await deleteApexLogsViaCollections(connection, logIds, (purged, total) => {
  console.log(`purged ${purged}/${total}`);
});
```
