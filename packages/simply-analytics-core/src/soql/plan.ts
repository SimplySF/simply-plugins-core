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
import type { ReportDefinition } from '../model.js';
import type { FieldType, SchemaResolver } from '../schema.js';
import { STANDARD_REPORT_TYPES, type StandardReportType } from '../standardReportTypes.js';
import type { GapCode } from './types.js';

/** One object in a report type's join chain. */
export type Level = {
  object: string;
  /** The custom report type's table path, such as `Account.Opportunities`. */
  tablePath: string;
  /** The child relationship name from the level above. */
  childRelationship?: string;
  /** The relationship name from this level's object to the level above's. */
  parentPath?: string;
  outer: boolean;
};

/** A report column's field: on which level, its path from that level's object, and its type. */
export type Resolved = { level: number; path: string; type?: FieldType };
export type Unresolved = { gap: GapCode; message: string };

/** How a report's columns map onto objects, and which object the query is FROM. */
export type Plan = {
  levels: Level[];
  /** The deepest level reachable by inner joins only: the FROM object. */
  fromLevel: number;
  standard?: StandardReportType;
  resolveColumn(column: string): Promise<Resolved | Unresolved>;
};

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The type of a field path such as `Owner.Email`, walking lookups from `object`. */
export async function fieldType(
  resolver: SchemaResolver,
  object: string,
  path: string,
): Promise<FieldType | undefined> {
  const segments = path.split('.');
  let current = object;
  for (const [index, segment] of segments.entries()) {
    // eslint-disable-next-line no-await-in-loop -- each step depends on the one before
    const info = await resolver.describeObject(current);
    if (!info) return undefined;
    if (index === segments.length - 1) return info.fields.get(segment.toLowerCase())?.type;
    const lookup = [...info.fields.values()].find(
      (field) => field.relationshipName !== undefined && sameName(field.relationshipName, segment),
    );
    // A polymorphic Owner points at User or Group; the report's owner columns are User fields.
    const next = lookup?.referenceTo?.find((target) => target === 'User') ?? lookup?.referenceTo?.[0];
    if (!next) return undefined;
    current = next;
  }
  return undefined;
}

/** A lookup field's relationship name, when nothing describes it: `AccountId` → `Account`, `X__c` → `X__r`. */
const derivedRelationship = (field: string): string =>
  /__c$/i.test(field) ? field.replace(/__c$/i, '__r') : field.replace(/Id$/, '');

function specialColumn(report: ReportDefinition, column: string): Unresolved | undefined {
  if (report.buckets.includes(column)) return { gap: 'bucket-field', message: `${column} is a bucket field` };
  if (report.customDetailFormulas.includes(column)) {
    return { gap: 'row-formula', message: `${column} is a row-level formula` };
  }
  return undefined;
}

function standardPlan(report: ReportDefinition, standard: StandardReportType, resolver: SchemaResolver): Plan {
  return {
    levels: [{ object: standard.object, tablePath: standard.object, outer: false }],
    fromLevel: 0,
    standard,
    async resolveColumn(column: string): Promise<Resolved | Unresolved> {
      const special = specialColumn(report, column);
      if (special) return special;
      const mapped = standard.columns[column];
      if (mapped) return { level: 0, path: mapped.field, type: mapped.type };
      // A custom field: `<Object>.<Field__c>`, on the report type's object or one it includes.
      const dot = column.indexOf('.');
      if (dot > 0) {
        const field = column.slice(dot + 1);
        const owner = Object.entries(standard.objects).find(([name]) => sameName(name, column.slice(0, dot)))?.[1];
        if (owner && /__c$/i.test(field)) {
          return { level: 0, path: `${owner.path}${field}`, type: await fieldType(resolver, owner.object, field) };
        }
      }
      return {
        gap: 'unmapped-column',
        message: `${column} has no SOQL field in the ${report.reportType} report type's map`,
      };
    },
  };
}

async function customLevels(report: ReportDefinition, resolver: SchemaResolver): Promise<Level[]> {
  const reportType = await resolver.reportType(report.reportType);
  if (!reportType) {
    throw new SfError(`The custom report type ${report.reportType} wasn't found.`, 'ReportTypeNotFound', [
      'Add its .reportType-meta.xml to the project, or pass --target-org to read it from the org.',
    ]);
  }
  const levels: Level[] = [{ object: reportType.baseObject, tablePath: reportType.baseObject, outer: false }];
  for (let join = reportType.join; join; join = join.join) {
    const parent = levels[levels.length - 1];
    const relationship = join.relationship;
    // eslint-disable-next-line no-await-in-loop -- each level depends on the one above
    const parentInfo = await resolver.describeObject(parent.object);
    const child = parentInfo?.childRelationships.find(
      (candidate) =>
        sameName(candidate.relationshipName, relationship) ||
        sameName(candidate.relationshipName, `${relationship}__r`) ||
        sameName(`${candidate.relationshipName}__r`, relationship),
    );
    if (!child) {
      throw new SfError(
        `The relationship ${relationship} on ${parent.object}, in report type ${report.reportType}, couldn't be resolved.`,
        'ReportTypeUnresolved',
        ['Pass --target-org so the relationship can be read from the org.'],
      );
    }
    // eslint-disable-next-line no-await-in-loop -- as above
    const lookup = (await resolver.describeObject(child.childSObject))?.fields.get(child.field.toLowerCase());
    levels.push({
      object: child.childSObject,
      tablePath: `${parent.tablePath}.${relationship}`,
      childRelationship: child.relationshipName,
      parentPath: lookup?.relationshipName ?? derivedRelationship(child.field),
      outer: join.outerJoin,
    });
  }
  return levels;
}

async function customPlan(report: ReportDefinition, resolver: SchemaResolver): Promise<Plan> {
  const levels = await customLevels(report, resolver);
  let fromLevel = 0;
  while (fromLevel + 1 < levels.length && !levels[fromLevel + 1].outer) fromLevel++;
  return {
    levels,
    fromLevel,
    async resolveColumn(column: string): Promise<Resolved | Unresolved> {
      const special = specialColumn(report, column);
      if (special) return special;
      // `<table path>$<field>`, such as `Account.Opportunities$Amount` or `Account$Owner.Email`.
      const dollar = column.lastIndexOf('$');
      if (dollar <= 0) {
        return { gap: 'unmapped-column', message: `${column} isn't a column of report type ${report.reportType}` };
      }
      const table = column.slice(0, dollar);
      const field = column.slice(dollar + 1);
      const level = levels.findIndex((candidate) => sameName(candidate.tablePath, table));
      if (level < 0) {
        return {
          gap: 'unmapped-column',
          message: `${column} is on ${table}, which report type ${report.reportType} doesn't join`,
        };
      }
      return { level, path: field, type: await fieldType(resolver, levels[level].object, field) };
    },
  };
}

/**
 * Works out the FROM object and how columns map onto it.
 *
 * @throws {SfError} `ReportTypeUnsupported`, `ReportTypeNotFound` or `ReportTypeUnresolved`.
 */
export async function planReport(report: ReportDefinition, resolver: SchemaResolver): Promise<Plan> {
  const standard =
    STANDARD_REPORT_TYPES[report.reportType] ??
    Object.entries(STANDARD_REPORT_TYPES).find(([name]) => sameName(name, report.reportType))?.[1];
  if (standard) return standardPlan(report, standard, resolver);
  if (/__c$/i.test(report.reportType)) return customPlan(report, resolver);
  throw new SfError(`The standard report type ${report.reportType} isn't supported yet.`, 'ReportTypeUnsupported', [
    `Supported standard report types: ${Object.keys(STANDARD_REPORT_TYPES).join(', ')}, and any custom report type.`,
  ]);
}

/** The relationship path from the FROM object up to `level`, ending in a dot, or `''`. */
export function prefixFor(plan: Plan, level: number): string {
  let prefix = '';
  for (let index = plan.fromLevel; index > level; index--) prefix += `${plan.levels[index].parentPath ?? ''}.`;
  return prefix;
}

/** A column's path as written in its query: from the FROM object, or from its subquery's object. */
export const pathIn = (plan: Plan, resolved: Resolved): string =>
  resolved.level <= plan.fromLevel ? `${prefixFor(plan, resolved.level)}${resolved.path}` : resolved.path;

export const isChild = (plan: Plan, resolved: { level: number }): boolean => resolved.level > plan.fromLevel;
