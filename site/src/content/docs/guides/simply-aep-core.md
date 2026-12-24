---
title: simply-aep-core
description: The primary functions of @simplysf/simply-aep-core, with worked examples.
---

Apex Enterprise Patterns ([fflib](https://github.com/apex-enterprise-patterns/fflib-apex-common),
[force-di](https://github.com/apex-enterprise-patterns/force-di),
[AT4DX](https://github.com/apex-enterprise-patterns/at4dx)) binding scan, resolution, and code generation. Full
signatures and types are in the [API reference](/api/simply-aep-core/readme/).

```sh
npm install @simplysf/simply-aep-core
```

Every example below assumes an authenticated `@salesforce/core`-style connection where relevant — see
[Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                        | Use                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read AT4DX bindings from source or from an org      | [`scanLocalBindings`](#scanning-local-force-app-source-for-at4dx-bindings), [`scanOrgBindings`](#scanning-local-force-app-source-for-at4dx-bindings)                      |
| See which binding wins for each interface or object | [`resolveBindings`](#scanning-local-force-app-source-for-at4dx-bindings)                                                                                                  |
| Find broken, duplicate, or ambiguous bindings       | [`validateBindings`](#validating-bindings-for-problems)                                                                                                                   |
| Create or change a binding, in source or in an org  | [`createBinding`](#creating-and-updating-a-binding), [`updateBinding`](#creating-and-updating-a-binding)                                                                  |
| Generate an fflib or AT4DX layer, with its tests    | [`generateSelector`](#generating-a-layer), [`generateDomain`](#generating-a-layer), [`generateService`](#generating-a-layer), [`generateUnitOfWork`](#generating-a-layer) |
| See which consumers would receive a platform event  | [`resolvePlatformEventDistribution`](#simulating-platform-event-distribution)                                                                                             |

## Scanning local `force-app` source for AT4DX bindings

`scanLocalBindings` reads `ApplicationFactory_*Binding__mdt` custom metadata records (service, selector,
domain, and unit of work) out of one or more source directories, without deploying anything:

```ts
import { scanLocalBindings, resolveBindings, ALL_BINDING_TYPES } from '@simplysf/simply-aep-core';

const scan = scanLocalBindings(['force-app'], ALL_BINDING_TYPES);
const bindings = resolveBindings(scan.records);

for (const binding of bindings) {
  console.log(binding.bindingType, binding.key, '->', binding.to, binding.effective ? '(effective)' : '');
}
```

## Validating bindings for problems

`validateBindings` takes a scan result (or raw records + the diagnostics that came with them) and
returns every issue it finds — ambiguous/missing SObject references, sequence collisions, duplicate
`DeveloperName`s, and more:

```ts
import { scanLocalBindings, validateBindings, ALL_BINDING_TYPES } from '@simplysf/simply-aep-core';

const scan = scanLocalBindings(['force-app'], ALL_BINDING_TYPES);
const issues = validateBindings(scan);

if (issues.length > 0) {
  for (const issue of issues) {
    console.error(`[${issue.severity}] ${issue.rule}: ${issue.message}`);
  }
  process.exitCode = 1;
}
```

## Scanning an org instead of local source

Same shape, but reads the metadata that's actually deployed to an org:

```ts
import { scanOrgBindings, ALL_BINDING_TYPES } from '@simplysf/simply-aep-core';

const scan = await scanOrgBindings(connection, ALL_BINDING_TYPES);
```

## Creating and updating a binding

`createBinding` writes a new record to local source (`sourceDir`), deploys it to an org (`connection`), or
both. It checks the result first, and refuses to write a binding that `validateBindings` would report as an
error unless you pass `force: true`.

```ts
import { BindingWriteError, createBinding, updateBinding } from '@simplysf/simply-aep-core';

try {
  await createBinding(
    {
      bindingType: 'Selector',
      developerName: 'Account_Selector',
      sobject: 'Account',
      to: 'AccountsSelector',
      priority: 1,
    },
    { sourceDir: 'force-app/main/default' },
  );
} catch (error) {
  if (error instanceof BindingWriteError) console.error(error.code, error.issues);
  throw error;
}

// Only the fields you pass change. `sourceDirs` is where to look for the existing record.
await updateBinding(
  { bindingType: 'Selector', developerName: 'Account_Selector', priority: 2 },
  { sourceDirs: ['force-app'] },
);
```

If you only want the XML text, `buildBindingXml(record, { label })` returns it without checking or writing
anything.

## Generating a layer

Each generator plans first and writes second, so a caller can show what it would write, check it,
and only then apply it. `planValidation` reports what the planned binding records would break in the
project — a second Domain binding for the same SObject, say — without counting problems that were
already there:

```ts
import { generateDomain, planValidation } from '@simplysf/simply-aep-core';

const preview = await generateDomain.plan(connection, { sobject: 'Account', flavor: 'at4dx' }, { projectRoot });
for (const file of preview.files) console.log(file.status, file.relativePath);

const issues = planValidation(preview, ['force-app', preview.baseDir]);
if (!issues.some((issue) => issue.severity === 'error')) {
  await generateDomain.apply(connection, preview); // refuses to replace existing files unless { overwrite: 'overwrite' }
}
```

`generateService`, `generateSelectorMethod`, `generateFieldSetInclusion`, `generateAction`, and
`generateCriteria` don't need an org: pass `undefined` as the connection.

Generation rejects invalid derived CMDT DeveloperNames rather than renaming them. SObject, class,
and service inputs must be identifiers; binding sequences must be finite, non-negative plain
decimals. `renderGenerationPlan(preview, policy?)` defaults to `EXISTS (will fail)` for existing
files; use `'overwrite'` or `'skip'` to reflect the chosen apply policy. Dry runs also refuse
existing files under the default policy. Writes are not atomic; `write-failed` and `cancelled`
errors include `data.created` so callers can report partial work.

## Simulating platform event distribution

`PlatformEvents_Subscription__mdt` records route platform events to consumer classes. Given a scan,
`resolvePlatformEventDistribution` answers "which consumers would AT4DX invoke for this event, and why
not the others?" without publishing anything.

```ts
import {
  resolvePlatformEventDistribution,
  scanLocalPlatformEventSubscriptions,
  validatePlatformEventSubscriptions,
} from '@simplysf/simply-aep-core';

const scan = scanLocalPlatformEventSubscriptions(['force-app/main/default']);
const issues = validatePlatformEventSubscriptions(scan);

const { matches, misses } = resolvePlatformEventDistribution(
  { eventBus: 'Order_Event__e', category: 'Fulfillment', eventName: 'OrderShipped' },
  scan.records,
);
```

## Other AT4DX records

The other three AT4DX record types follow the same pattern as the bindings above: scan, validate, then create or update.

| Record type                                            | Scan                                                                       | Check or resolve                                                         | Create or update                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Domain process bindings (trigger actions and criteria) | `scanLocalDomainProcessBindings`, `scanOrgDomainProcessBindings`           | `resolveDomainProcessBindings`, `validateDomainProcessBindings`          | `createDomainProcessBinding`, `updateDomainProcessBinding`           |
| Selector field set inclusions                          | `scanLocalFieldSetInclusions`, `scanOrgFieldSetInclusions`                 | `validateFieldSetInclusions`                                             | `createFieldSetInclusion`, `updateFieldSetInclusion`                 |
| Platform event subscriptions                           | `scanLocalPlatformEventSubscriptions`, `scanOrgPlatformEventSubscriptions` | `validatePlatformEventSubscriptions`, `resolvePlatformEventDistribution` | `createPlatformEventSubscription`, `updatePlatformEventSubscription` |
