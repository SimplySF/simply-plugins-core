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

// Everything exported from this file is this package's public API and is semver-covered: adding an
// export is a minor/patch change, but removing or renaming one is breaking. `test/index.test.ts`
// pins the exported-key list down so an accidental removal fails a test instead of silently shipping
// in a patch release. See docs/design/0073-report-to-soql.md for why this package exists.

export type {
  ReportColumn,
  ReportCrossFilter,
  ReportDefinition,
  ReportFilter,
  ReportFilterItem,
  ReportGrouping,
  ReportTimeFrameFilter,
  ReportTypeDefinition,
  ReportTypeJoin,
} from './model.js';
export { parseReport, parseReportType, reportFromMetadata, reportTypeFromMetadata } from './parse.js';
export {
  builtInSchemaResolver,
  chainResolvers,
  type ChildRelationshipInfo,
  type FieldInfo,
  type FieldType,
  type ObjectInfo,
  type RunningUser,
  type SchemaResolver,
} from './schema.js';
export { projectSchemaResolver } from './resolvers/projectSchemaResolver.js';
export { orgSchemaResolver } from './resolvers/orgSchemaResolver.js';
export { isReportId, readOrgReport } from './readOrgReport.js';
export { STANDARD_REPORT_TYPES, type StandardColumn, type StandardReportType } from './standardReportTypes.js';
export { KNOWN_INTERVALS } from './soql/intervals.js';
export { reportToSoql } from './soql/reportToSoql.js';
export type {
  GapCode,
  ReportSoqlMode,
  ReportSoqlResult,
  ReportSoqlWarning,
  ReportToSoqlOptions,
} from './soql/types.js';
