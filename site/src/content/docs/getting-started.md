---
title: Get Started
description: Install a Simply Plugins Core package, connect to an org, and run your first query.
---

## Requirements

- Node.js `^22.13.0`, `^24.0.0`, or `^26.0.0`
- An ES module project (`"type": "module"` in `package.json`), or a dynamic `import()`

## Install

Each package is independent, so install only the ones you use. This page uses two, plus `@salesforce/core`
for connecting to an org:

```sh
npm install @simplysf/simply-core @simplysf/simply-data-core @salesforce/core
```

## Connect to an org

Most functions take an authenticated `@salesforce/core` `Connection`. For an org you've already logged in to
with the Salesforce CLI, look it up by alias or username:

```ts
import { Org } from '@salesforce/core';

const org = await Org.create({ aliasOrUsername: 'my-org' });
const connection = org.getConnection();
```

The guides use `connection` to mean this object. To log in with a Connected App's client credentials instead,
see [`authenticateClientCredentials`](/guides/simply-core/#authenticating-with-client-credentials).

## Read some records

`queryTyped` streams the results of any query, however large:

```ts
import { queryTyped } from '@simplysf/simply-core';

type Account = { Id: string; Name: string; AnnualRevenue: number | null };

for await (const account of queryTyped<Account>(connection, 'SELECT Id, Name, AnnualRevenue FROM Account')) {
  console.log(account.Name, account.AnnualRevenue ?? 0);
}
```

## Write some records

`importRecords` takes an array, a CSV file, or any other iterable, and yields a result for each record:

```ts
import { importRecords, readCsvRecords } from '@simplysf/simply-data-core';

for await (const result of importRecords(connection, readCsvRecords('./contacts.csv'), {
  sobject: 'Contact',
  operation: 'insert',
  api: 'bulk2',
})) {
  if (!result.success) console.error(result.record, result.error);
}
```

## Where to go next

- [Find a function](/functions/) lists the primary functions of every package by what you want to do.
- The **Guides** in the sidebar open with a package's primary functions, then show each one in use.
- The **API Reference** in the sidebar has every export. Where a package has many functions, its primary ones are listed first.
