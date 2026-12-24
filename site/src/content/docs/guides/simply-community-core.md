---
title: simply-community-core
description: The primary functions of @simplysf/simply-community-core, with worked examples.
---

Community publish/deploy/domain-verification logic and site-file discovery. Full signatures and
types are in the [API reference](/api/simply-community-core/readme/).

```sh
npm install @simplysf/simply-community-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection` — see
[Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                    | Use                                                            |
| ----------------------------------------------- | -------------------------------------------------------------- |
| Find a site by name                             | [`queryNetworkByName`](#publishing-a-community)                |
| Publish a site and wait for it to finish        | [`publishCommunity`](#publishing-a-community)                  |
| Check whether a custom domain exists in the org | [`verifyDomain`](#verifying-a-custom-domain)                   |
| Set a site's custom domain in its metadata      | [`patchCustomSiteXml`](#finding-and-patching-a-sites-metadata) |
| Deploy just the files you changed               | [`deployChangedFiles`](#deploying-the-files-you-changed)       |

## Publishing a community

```ts
import { publishCommunity, queryNetworkByName } from '@simplysf/simply-community-core';

const network = await queryNetworkByName(connection, 'Customer Portal'); // throws if there's no such site
const result = await publishCommunity({ connection, networkId: network.Id, wait: 10 }); // minutes
```

## Finding and patching a site's metadata

```ts
import { resolveSearchRoots, resolveSiteFile, patchCustomSiteXml } from '@simplysf/simply-community-core';
import fs from 'node:fs/promises';

const roots = await resolveSearchRoots(undefined, process.cwd());
const siteFile = await resolveSiteFile('MySite', roots);

const currentXml = await fs.readFile(siteFile, 'utf-8');
const { xml, previousDomains } = patchCustomSiteXml(currentXml, { domain: 'my.example.com', primary: true });
```

## Verifying a custom domain

```ts
import { verifyDomain } from '@simplysf/simply-community-core';

const check = await verifyDomain(connection, 'my.example.com');
```

`check.status` is `found`, `missing`, or `unavailable`.

## Deploying the files you changed

After patching a site's metadata, deploy only that file:

```ts
import { Duration } from '@salesforce/kit';
import { deployChangedFiles } from '@simplysf/simply-community-core';

await fs.writeFile(siteFile, xml);

const result = await deployChangedFiles({ connection, filePaths: [siteFile], wait: Duration.minutes(10) });
for (const failure of result.failures) console.error(`${failure.fullName}: ${failure.error}`);
```
