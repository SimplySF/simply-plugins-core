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

import { SfError } from '@salesforce/core';
import type { ReportDefinition, ReportGrouping } from '../model.js';
import { builtInSchemaResolver, chainResolvers } from '../schema.js';
import {
  addCrossFilterClauses,
  addFilterClauses,
  addParamClauses,
  addScopeClause,
  addTimeFrameClauses,
  Conversion,
  warnUnconvertible,
} from './clauses.js';
import { isChild, pathIn, planReport, sameName, type Resolved } from './plan.js';
import type { ReportSoqlMode, ReportSoqlResult, ReportToSoqlOptions } from './types.js';

type Column = { resolved: Resolved; aggregateTypes: string[] };

const direction = (order: string | undefined): string => (order?.toLowerCase().startsWith('desc') ? 'DESC' : 'ASC');

const groupingsOf = (report: ReportDefinition): ReportGrouping[] => [
  ...report.groupingsDown,
  ...report.groupingsAcross,
];

const reportLabel = (report: ReportDefinition): string => report.name || 'this report';

/** Each query level's SELECT fields, ORDER BY terms, keyed by level (`-1` for the FROM object). */
class Shape {
  public readonly select = new Map<number, string[]>();
  public readonly order = new Map<number, string[]>();

  public constructor(private readonly conversion: Conversion) {}

  public key(resolved: { level: number }): number {
    return isChild(this.conversion.plan, resolved) ? resolved.level : -1;
  }

  public addSelect(resolved: Resolved): void {
    const key = this.key(resolved);
    const path = pathIn(this.conversion.plan, resolved);
    const list = this.select.get(key) ?? [];
    if (!list.some((existing) => sameName(existing, path))) list.push(path);
    this.select.set(key, list);
  }

  public addOrder(resolved: Resolved, order: string | undefined): void {
    const key = this.key(resolved);
    this.order.set(key, [
      ...(this.order.get(key) ?? []),
      `${pathIn(this.conversion.plan, resolved)} ${direction(order)}`,
    ]);
  }
}

/** The child subqueries in use, nested from the deepest level up. */
function nestedSubquery(conversion: Conversion, shape: Shape): string | undefined {
  const { plan } = conversion;
  const used = [...shape.select.keys(), ...shape.order.keys(), ...conversion.child.keys()].filter(
    (level) => level > plan.fromLevel,
  );
  if (used.length === 0) return undefined;
  let nested: string | undefined;
  for (let level = Math.max(...used); level > plan.fromLevel; level--) {
    const fields = [...(shape.select.get(level) ?? ['Id'])];
    if (nested) fields.push(nested);
    const where = conversion.child.get(level);
    const order = shape.order.get(level);
    const from = plan.levels[level].childRelationship ?? plan.levels[level].object;
    nested =
      `(SELECT ${fields.join(', ')} FROM ${from}` +
      (where?.length ? ` WHERE ${where.join(' AND ')}` : '') +
      (order?.length ? ` ORDER BY ${order.join(', ')}` : '') +
      ')';
  }
  return nested;
}

function assemble(parts: {
  select: string[];
  object: string;
  where: string[];
  groupBy?: string[];
  orderBy?: string[];
  limit?: number;
}): string {
  const lines = [`SELECT ${parts.select.join(', ')}`, `FROM ${parts.object}`];
  if (parts.where.length > 0) lines.push(`WHERE ${parts.where.join('\n  AND ')}`);
  if (parts.groupBy?.length) lines.push(`GROUP BY ${parts.groupBy.join(', ')}`);
  if (parts.orderBy?.length) lines.push(`ORDER BY ${parts.orderBy.join(', ')}`);
  if (parts.limit !== undefined) lines.push(`LIMIT ${parts.limit}`);
  return lines.join('\n');
}

async function detailQuery(
  conversion: Conversion,
  columns: Column[],
  object: string,
): Promise<{ soql: string; mode: ReportSoqlMode }> {
  const { report, plan } = conversion;
  const shape = new Shape(conversion);
  shape.addSelect({ level: plan.fromLevel, path: 'Id' });
  for (const { resolved } of columns) shape.addSelect(resolved);
  for (const [index, grouping] of groupingsOf(report).entries()) {
    // eslint-disable-next-line no-await-in-loop -- describes are cached, and warnings keep their order
    const resolved = await conversion.resolve(grouping.field, `grouping ${index + 1} (${grouping.field})`);
    if (!resolved) continue;
    shape.addSelect(resolved);
    shape.addOrder(resolved, grouping.sortOrder);
  }
  if (report.sortColumn) {
    const resolved = await conversion.resolve(report.sortColumn, `sort column (${report.sortColumn})`);
    if (resolved) shape.addOrder(resolved, report.sortOrder);
  }
  const nested = nestedSubquery(conversion, shape);
  if (nested && report.rowLimit !== undefined) {
    conversion.warn(
      'other',
      'row limit',
      `the row limit (${report.rowLimit}) applies to ${object} records here, not to report rows.`,
    );
  }
  const select = [...(shape.select.get(-1) ?? []), ...(nested ? [nested] : [])];
  const soql = assemble({
    select,
    object,
    where: conversion.main,
    orderBy: shape.order.get(-1),
    limit: report.rowLimit,
  });
  return { soql, mode: nested ? 'parent-child' : 'detail' };
}

const AGGREGATES: Record<string, string> = {
  Sum: 'SUM',
  Average: 'AVG',
  Maximum: 'MAX',
  Minimum: 'MIN',
  Unique: 'COUNT_DISTINCT',
};

// Each date granularity's GROUP BY functions. `Day` depends on whether the field has a time.
const GRANULARITY: Record<string, string[]> = {
  Week: ['CALENDAR_YEAR', 'WEEK_IN_YEAR'],
  Month: ['CALENDAR_YEAR', 'CALENDAR_MONTH'],
  Quarter: ['CALENDAR_YEAR', 'CALENDAR_QUARTER'],
  Year: ['CALENDAR_YEAR'],
  FiscalQuarter: ['FISCAL_YEAR', 'FISCAL_QUARTER'],
  FiscalYear: ['FISCAL_YEAR'],
  MonthInYear: ['CALENDAR_MONTH'],
  DayInMonth: ['DAY_IN_MONTH'],
};

const alias = (path: string, suffix: string): string => `${path.replace(/[^A-Za-z0-9]+/g, '_')}_${suffix}`;

function aggregateUnsupported(report: ReportDefinition, why: string): SfError {
  return new SfError(`--aggregate can't be used with ${reportLabel(report)}: ${why}.`, 'AggregateUnsupported');
}

function groupExpressions(
  conversion: Conversion,
  grouping: ReportGrouping,
  resolved: Resolved,
  element: string,
): string[] {
  const field = pathIn(conversion.plan, resolved);
  const granularity = grouping.dateGranularity;
  if (!granularity || granularity === 'None') return [field];
  if (granularity === 'Day') {
    // Salesforce writes Day onto every grouping, date or not; only a datetime needs DAY_ONLY.
    return [resolved.type === 'datetime' ? `DAY_ONLY(${field})` : field];
  }
  const functions = GRANULARITY[granularity];
  if (functions) return functions.map((fn) => `${fn}(${field})`);
  conversion.warn('other', element, `the ${granularity} date grouping isn't known, so it's grouped by the whole date.`);
  return [field];
}

async function aggregateQuery(conversion: Conversion, columns: Column[], object: string): Promise<string> {
  const { report, plan } = conversion;
  if (columns.some(({ resolved }) => isChild(plan, resolved)) || conversion.child.size > 0) {
    throw aggregateUnsupported(report, "its outer join needs child subqueries, which can't be grouped");
  }
  const groups: Array<{ expression: string; order: string }> = [];
  for (const [index, grouping] of groupingsOf(report).entries()) {
    const element = `grouping ${index + 1} (${grouping.field})`;
    // eslint-disable-next-line no-await-in-loop -- describes are cached, and warnings keep their order
    const resolved = await conversion.resolve(grouping.field, element);
    if (!resolved) continue;
    if (isChild(plan, resolved))
      throw aggregateUnsupported(report, `it groups by ${grouping.field}, which is in a child subquery`);
    const order = direction(grouping.sortOrder);
    for (const expression of groupExpressions(conversion, grouping, resolved, element))
      groups.push({ expression, order });
  }
  const select = [...groups.map(({ expression }) => expression), 'COUNT(Id) RecordCount'];
  for (const { resolved, aggregateTypes } of columns) {
    for (const type of aggregateTypes) {
      const fn = AGGREGATES[type];
      if (fn) select.push(`${fn}(${pathIn(plan, resolved)}) ${alias(resolved.path, type)}`);
      else conversion.warn('other', `column ${resolved.path}`, `the ${type} summary isn't known; left out.`);
    }
  }
  return assemble({
    select,
    object,
    where: conversion.main,
    groupBy: groups.map(({ expression }) => expression),
    orderBy: groups.map(({ expression, order }) => `${expression} ${order}`),
  });
}

/**
 * Converts a report into the SOQL query for the same records. Everything SOQL can express is
 * converted; anything else is left out and listed in `warnings`.
 *
 * @throws {SfError} `JoinedReportUnsupported` for a joined report.
 * @throws {SfError} `ReportTypeUnsupported` for a standard report type with no map.
 * @throws {SfError} `ReportTypeNotFound` or `ReportTypeUnresolved` for a custom report type that can't be read or resolved.
 * @throws {SfError} `AggregateUnsupported` for `aggregate` on a tabular report, or one that needs child subqueries.
 */
export async function reportToSoql(
  report: ReportDefinition,
  options: ReportToSoqlOptions = {},
): Promise<ReportSoqlResult> {
  if (/^multiblock$/i.test(report.format)) {
    throw new SfError(
      `${report.name || 'The report'} is a joined report, which has no single-query equivalent.`,
      'JoinedReportUnsupported',
    );
  }
  if (options.aggregate && !/^(summary|matrix)$/i.test(report.format)) {
    throw aggregateUnsupported(
      report,
      `it's ${report.format.toLowerCase()}, and only summary and matrix reports have groupings`,
    );
  }
  const resolver = chainResolvers(options.resolver, builtInSchemaResolver());
  const plan = await planReport(report, resolver);
  const conversion = new Conversion(report, plan, resolver);

  const columns: Column[] = [];
  for (const [index, column] of report.columns.entries()) {
    // eslint-disable-next-line no-await-in-loop -- describes are cached, and warnings keep their order
    const resolved = await conversion.resolve(column.field, `column ${index + 1} (${column.field})`);
    if (resolved) columns.push({ resolved, aggregateTypes: column.aggregateTypes });
  }
  await addFilterClauses(conversion);
  await addTimeFrameClauses(conversion);
  await addScopeClause(conversion);
  addParamClauses(conversion);
  await addCrossFilterClauses(conversion);
  warnUnconvertible(conversion);

  const object = plan.levels[plan.fromLevel].object;
  const { soql, mode } = options.aggregate
    ? { soql: await aggregateQuery(conversion, columns, object), mode: 'aggregate' as const }
    : await detailQuery(conversion, columns, object);
  return { soql, object, mode, warnings: conversion.warnings, notices: conversion.notices };
}
