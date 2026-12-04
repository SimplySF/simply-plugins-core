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

import { XMLParser } from 'fast-xml-parser';
import { SfError } from '@salesforce/core';
import type {
  ReportCrossFilter,
  ReportDefinition,
  ReportFilterItem,
  ReportGrouping,
  ReportTypeDefinition,
  ReportTypeJoin,
} from './model.js';

type Raw = Record<string, unknown>;

// Elements that can repeat. fast-xml-parser returns a single occurrence as an object unless told.
const ARRAY_TAGS = new Set([
  'columns',
  'criteriaItems',
  'aggregateTypes',
  'groupingsDown',
  'groupingsAcross',
  'crossFilters',
  'buckets',
  'customDetailFormulas',
  'aggregates',
  'params',
  'sections',
  'dataCategoryFilters',
  'block',
]);

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (tagName): boolean => ARRAY_TAGS.has(tagName),
});

function parseRoot(xml: string, root: string): Raw {
  let doc: Raw;
  try {
    doc = parser.parse(xml) as Raw;
  } catch (error) {
    throw new SfError(`The ${root} XML couldn't be parsed: ${(error as Error).message}`, 'InvalidReportXml');
  }
  const body = doc[root];
  if (body === undefined || typeof body !== 'object' || body === null) {
    throw new SfError(`The XML isn't a ${root}: it has no <${root}> root element.`, 'InvalidReportXml');
  }
  return body as Raw;
}

const asArray = (value: unknown): unknown[] =>
  value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];

function asString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

const asBoolean = (value: unknown): boolean => value === true || asString(value)?.toLowerCase() === 'true';

const nonEmpty = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

function filterItem(raw: unknown): ReportFilterItem {
  const item = (raw ?? {}) as Raw;
  return {
    column: asString(item.column) ?? '',
    operator: asString(item.operator) ?? '',
    value: asString(item.value),
    columnToColumn: asBoolean(item.columnToColumn),
  };
}

function grouping(raw: unknown): ReportGrouping {
  const item = (raw ?? {}) as Raw;
  return {
    field: asString(item.field) ?? '',
    sortOrder: nonEmpty(asString(item.sortOrder)),
    dateGranularity: nonEmpty(asString(item.dateGranularity)),
  };
}

function crossFilter(raw: unknown): ReportCrossFilter {
  const item = (raw ?? {}) as Raw;
  return {
    operation: asString(item.operation) ?? 'with',
    primaryTableColumn: asString(item.primaryTableColumn) ?? '',
    relatedTable: asString(item.relatedTable) ?? '',
    relatedTableJoinColumn: asString(item.relatedTableJoinColumn) ?? '',
    criteriaItems: asArray(item.criteriaItems).map(filterItem),
  };
}

const developerNames = (value: unknown): string[] =>
  asArray(value)
    .map((item) => asString((item as Raw)?.developerName))
    .filter((name): name is string => Boolean(name));

/**
 * Reads a report from the object form of its metadata: what `fast-xml-parser` makes of a
 * `.report-meta.xml` file, or what the Metadata API's `readMetadata('Report', …)` returns.
 */
export function reportFromMetadata(raw: Raw): ReportDefinition {
  const filter = raw.filter as Raw | undefined;
  const timeFrame = raw.timeFrameFilter as Raw | undefined;
  const rowLimit = asString(raw.rowLimit);
  return {
    name: asString(raw.name) ?? '',
    fullName: nonEmpty(asString(raw.fullName)),
    reportType: asString(raw.reportType) ?? '',
    format: asString(raw.format) ?? 'Tabular',
    columns: asArray(raw.columns).map((column) => {
      const item = (column ?? {}) as Raw;
      return {
        field: asString(item.field) ?? '',
        aggregateTypes: asArray(item.aggregateTypes)
          .map(asString)
          .filter((type): type is string => Boolean(type)),
      };
    }),
    filter:
      filter && typeof filter === 'object'
        ? {
            criteriaItems: asArray(filter.criteriaItems).map(filterItem),
            booleanFilter: nonEmpty(asString(filter.booleanFilter)),
          }
        : undefined,
    groupingsDown: asArray(raw.groupingsDown).map(grouping),
    groupingsAcross: asArray(raw.groupingsAcross).map(grouping),
    timeFrameFilter:
      timeFrame && typeof timeFrame === 'object' && asString(timeFrame.dateColumn)
        ? {
            dateColumn: asString(timeFrame.dateColumn) ?? '',
            interval: asString(timeFrame.interval) ?? '',
            startDate: nonEmpty(asString(timeFrame.startDate)),
            endDate: nonEmpty(asString(timeFrame.endDate)),
          }
        : undefined,
    crossFilters: asArray(raw.crossFilters).map(crossFilter),
    scope: nonEmpty(asString(raw.scope)),
    sortColumn: nonEmpty(asString(raw.sortColumn)),
    sortOrder: nonEmpty(asString(raw.sortOrder)),
    rowLimit: rowLimit && /^\d+$/.test(rowLimit) ? Number(rowLimit) : undefined,
    params: asArray(raw.params)
      .map((param) => ({ name: asString((param as Raw)?.name) ?? '', value: asString((param as Raw)?.value) ?? '' }))
      .filter((param) => param.name !== ''),
    buckets: developerNames(raw.buckets),
    customDetailFormulas: developerNames(raw.customDetailFormulas),
    aggregates: developerNames(raw.aggregates),
    roleHierarchyFilter: nonEmpty(asString(raw.roleHierarchyFilter)),
    territoryHierarchyFilter: nonEmpty(asString(raw.territoryHierarchyFilter)),
    userFilter: nonEmpty(asString(raw.userFilter)),
    historical:
      raw.historicalSelector !== undefined && raw.historicalSelector !== null && raw.historicalSelector !== '',
    dataCategoryFilters: asArray(raw.dataCategoryFilters).length > 0,
    division: nonEmpty(asString(raw.division)),
    currency: nonEmpty(asString(raw.currency)),
  };
}

function join(raw: unknown): ReportTypeJoin | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const item = raw as Raw;
  const relationship = asString(item.relationship);
  if (!relationship) return undefined;
  return { relationship, outerJoin: asBoolean(item.outerJoin), join: join(item.join) };
}

/** Reads a custom report type from the object form of its metadata, as for {@link reportFromMetadata}. */
export function reportTypeFromMetadata(raw: Raw, name?: string): ReportTypeDefinition {
  return {
    name: name ?? asString(raw.fullName) ?? '',
    baseObject: asString(raw.baseObject) ?? '',
    join: join(raw.join),
  };
}

/**
 * Parses a `.report-meta.xml` file's contents.
 *
 * @throws {SfError} `InvalidReportXml` if it isn't XML with a `<Report>` root.
 */
export function parseReport(xml: string): ReportDefinition {
  return reportFromMetadata(parseRoot(xml, 'Report'));
}

/**
 * Parses a `.reportType-meta.xml` file's contents. `name` is the report type's name, which the file
 * itself doesn't contain: it comes from the file name.
 *
 * @throws {SfError} `InvalidReportXml` if it isn't XML with a `<ReportType>` root.
 */
export function parseReportType(xml: string, name: string): ReportTypeDefinition {
  return reportTypeFromMetadata(parseRoot(xml, 'ReportType'), name);
}

/** Parses any metadata file's root element into its object form; used for field metadata. */
export function parseMetadataXml(xml: string, root: string): Raw {
  return parseRoot(xml, root);
}
