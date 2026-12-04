/*
 * Copyright (c) 2026, SimplySF.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { SchemaResolver } from '../schema.js';

/** Why part of a report was left out of the query. See docs/design/0073-report-to-soql.md. */
export type GapCode =
  | 'unmapped-column'
  | 'bucket-field'
  | 'row-formula'
  | 'summary-formula'
  | 'column-to-column'
  | 'operator'
  | 'value'
  | 'field-type'
  | 'filter-logic'
  | 'scope'
  | 'hierarchy-filter'
  | 'cross-filter'
  | 'historical'
  | 'other';

export type ReportSoqlWarning = {
  code: GapCode;
  /** The report element, such as `filter 2 (AMOUNT)` or `scope`. */
  element: string;
  message: string;
};

/** `detail` rows; `aggregate` groups (`--aggregate`); `parent-child` rows with child subqueries. */
export type ReportSoqlMode = 'detail' | 'aggregate' | 'parent-child';

export type ReportSoqlResult = {
  soql: string;
  /** The FROM object. */
  object: string;
  mode: ReportSoqlMode;
  /** What was left out. Empty when the query is exact. */
  warnings: ReportSoqlWarning[];
  /** Things worth knowing that aren't gaps, such as whose ID stands in for "My". */
  notices: string[];
};

export type ReportToSoqlOptions = {
  /** Where to learn about objects, fields and custom report types. */
  resolver?: SchemaResolver;
  /** For a summary or matrix report, a GROUP BY query with its summaries instead of the detail rows. */
  aggregate?: boolean;
};
