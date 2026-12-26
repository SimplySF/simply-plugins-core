---
title: simply-schema-core
description: The primary functions of @simplysf/simply-schema-core, with worked examples.
---

sObject schema generation (CSV/Excel parsing, field/object normalization) and interactive
schema-report rendering. Full signatures and types are in the
[API reference](/api/simply-schema-core/readme/).

```sh
npm install @simplysf/simply-schema-core
```

## Primary functions

Start with these. Each one links to a worked example below.

| You want to…                                                                    | Use                                                                                                                                                             |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Render an interactive report of objects and their relationships                 | [`buildSchemaReportHtml`](#rendering-an-interactive-schema-report)                                                                                              |
| Read an object's definition, fields, and picklist values from an Excel workbook | [`getObjectInfo`](#parsing-an-excel-schema-workbook), [`getFieldInfo`](#parsing-an-excel-schema-workbook), [`getValuesInfo`](#parsing-an-excel-schema-workbook) |

## Parsing an Excel schema workbook

```ts
import { getObjectInfo, getFieldInfo, getValuesInfo } from '@simplysf/simply-schema-core';
import ExcelJS from 'exceljs';

const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile('./schema.xlsx');

const objectInfo = getObjectInfo(workbook);
const fieldRows = getFieldInfo(workbook);
const values = getValuesInfo(workbook.getWorksheet('Status__c')); // a worksheet of picklist values
```

## Normalizing CSV/Excel field values

```ts
import { toBoolean, blankToUndefined } from '@simplysf/simply-schema-core';

const required = toBoolean(csvRow.Required);
const description = blankToUndefined(csvRow.Description);
```

## Rendering an interactive schema report

```ts
import { buildSchemaReportHtml } from '@simplysf/simply-schema-core';

const html = buildSchemaReportHtml({ username: org.username, nodes, edges, relationships });
```
