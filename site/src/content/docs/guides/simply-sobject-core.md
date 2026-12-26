---
title: simply-sobject-core
description: The primary functions of @simplysf/simply-sobject-core, with worked examples.
---

Field history object derivation/filtering and relationship-field discovery. Full signatures and
types are in the [API reference](/api/simply-sobject-core/readme/).

```sh
npm install @simplysf/simply-sobject-core
```

Every example below assumes you already have an authenticated `@salesforce/core` `Connection` — see
[Get Started](/getting-started/).

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                                      | Use                                                                                                                                                                |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Find an object's field history object and the field that points to its parent     | [`getHistoryObjectName`](#deriving-a-field-history-objects-name-and-parent-lookup), [`getParentIdField`](#deriving-a-field-history-objects-name-and-parent-lookup) |
| Turn a saved filter into a SOQL `WHERE` clause                                    | [`buildWhereClause`](#filtering-field-history-records)                                                                                                             |
| Apply the parts of that filter SOQL can't                                         | [`recordMatchesClientFilters`](#filtering-field-history-records)                                                                                                   |
| Find the readable parent fields of an object's lookups, such as `RecordType.Name` | [`discoverRelationshipFields`](#discovering-relationship-fields)                                                                                                   |

## Deriving a field history object's name and parent lookup

```ts
import { getHistoryObjectName, getParentIdField } from '@simplysf/simply-sobject-core';

getHistoryObjectName('Opportunity'); // 'OpportunityFieldHistory'
getParentIdField('My_Object__c'); // 'ParentId'
```

## Filtering field history records

```ts
import { FilterConfigSchema, buildWhereClause, recordMatchesClientFilters } from '@simplysf/simply-sobject-core';

const filter = FilterConfigSchema.parse(JSON.parse(rawJson));
const whereClause = buildWhereClause(filter, 'AccountId', new Set(['AccountId', 'CreatedDate']));
// ...run the query, then for each returned record:
const included = recordMatchesClientFilters(record, filter, 'AccountId', new Set(['AccountId', 'CreatedDate']));
```

The record can come from `queryTyped` or `queryRecords`. `OldValue` and `NewValue` have no fixed type, so a
number there arrives as `100` over REST and as text over Bulk API 2.0. The filter treats both the same.

## Discovering relationship fields

```ts
import { discoverRelationshipFields } from '@simplysf/simply-sobject-core';

const describeResult = await connection.describe('Account');
const relationshipPaths = await discoverRelationshipFields(connection, describeResult.fields);
```
