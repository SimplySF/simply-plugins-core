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

/** One filter condition of a report, as the Metadata API's `ReportFilterItem` stores it. */
export type ReportFilterItem = {
  /** The report column, such as `AMOUNT`, `Account.Custom__c` or `Account.Opportunities$Amount`. */
  column: string;
  /** `equals`, `notEqual`, `lessThan`, `greaterThan`, `lessOrEqual`, `greaterOrEqual`, `contains`, `notContain`, `startsWith`, `includes`, `excludes` or `within`. */
  operator: string;
  /** The value as stored: several values are comma-separated, and dates are in the saving user's locale. */
  value?: string;
  /** Whether the value is another column, which SOQL can't compare against. */
  columnToColumn: boolean;
};

export type ReportFilter = {
  criteriaItems: ReportFilterItem[];
  /** Filter logic such as `1 AND (2 OR 3)`, numbering `criteriaItems` from 1. */
  booleanFilter?: string;
};

export type ReportColumn = {
  field: string;
  /** `Sum`, `Average`, `Maximum`, `Minimum` or `Unique`, for a summary or matrix report. */
  aggregateTypes: string[];
};

export type ReportGrouping = {
  field: string;
  sortOrder?: string;
  /** `Day`, `Week`, `Month`, `Quarter`, `Year`, `FiscalQuarter`, `FiscalYear`, `MonthInYear` or `DayInMonth`. */
  dateGranularity?: string;
};

export type ReportTimeFrameFilter = {
  dateColumn: string;
  /** Such as `INTERVAL_CURFY` or `INTERVAL_CUSTOM`. */
  interval: string;
  startDate?: string;
  endDate?: string;
};

export type ReportCrossFilter = {
  /** `with` or `without`. */
  operation: string;
  primaryTableColumn: string;
  relatedTable: string;
  relatedTableJoinColumn: string;
  criteriaItems: ReportFilterItem[];
};

/** The parts of a report's metadata that decide which records it shows. */
export type ReportDefinition = {
  /** The report's label. */
  name: string;
  /** `<FolderDeveloperName>/<ReportDeveloperName>`, when read from an org. */
  fullName?: string;
  /** A standard report type such as `Opportunity` or `AccountList`, or a custom one ending in `__c`. */
  reportType: string;
  /** `Tabular`, `Summary`, `Matrix` or `MultiBlock` (joined). */
  format: string;
  columns: ReportColumn[];
  filter?: ReportFilter;
  groupingsDown: ReportGrouping[];
  groupingsAcross: ReportGrouping[];
  timeFrameFilter?: ReportTimeFrameFilter;
  crossFilters: ReportCrossFilter[];
  scope?: string;
  sortColumn?: string;
  sortOrder?: string;
  rowLimit?: number;
  /** Report-type-specific standard filters, such as an Opportunity report's `open` and `probability`. */
  params: Array<{ name: string; value: string }>;
  /** Developer names of the bucket fields. */
  buckets: string[];
  /** Developer names of the row-level formulas. */
  customDetailFormulas: string[];
  /** Developer names of the summary formulas. */
  aggregates: string[];
  roleHierarchyFilter?: string;
  territoryHierarchyFilter?: string;
  userFilter?: string;
  historical: boolean;
  dataCategoryFilters: boolean;
  division?: string;
  currency?: string;
};

export type ReportTypeJoin = {
  /** The child relationship name from the object above, such as `Opportunities`. */
  relationship: string;
  /** `true` for "with or without". */
  outerJoin: boolean;
  join?: ReportTypeJoin;
};

/** The parts of a custom report type that decide its objects and joins. */
export type ReportTypeDefinition = {
  name: string;
  baseObject: string;
  join?: ReportTypeJoin;
};
