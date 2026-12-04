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

import type { ReportCrossFilter, ReportDefinition, ReportFilterItem } from '../model.js';
import type { RunningUser, SchemaResolver } from '../schema.js';
import { parseBooleanFilter, renderBooleanFilter } from './booleanFilter.js';
import { intervalLiterals } from './intervals.js';
import { fieldType, isChild, pathIn, prefixFor, sameName, type Plan, type Resolved } from './plan.js';
import type { GapCode, ReportSoqlWarning } from './types.js';
import { escapeString, filterCondition, isoDate } from './values.js';

/** A WHERE condition, and the level whose query it belongs in. */
type Clause = { level: number; condition: string };

/** What one conversion has collected so far. */
export class Conversion {
  public readonly warnings: ReportSoqlWarning[] = [];
  public readonly notices: string[] = [];
  /** Conditions on the FROM object's query. */
  public readonly main: string[] = [];
  /** Conditions on each child level's subquery. */
  public readonly child = new Map<number, string[]>();

  public constructor(
    public readonly report: ReportDefinition,
    public readonly plan: Plan,
    public readonly resolver: SchemaResolver,
  ) {}

  public warn(code: GapCode, element: string, message: string): void {
    this.warnings.push({ code, element, message });
  }

  /** Resolves a report column, recording a warning and returning `undefined` if it can't be. */
  public async resolve(column: string, element: string): Promise<Resolved | undefined> {
    const result = await this.plan.resolveColumn(column);
    if (!('gap' in result)) return result;
    this.warn(result.gap, element, `${result.message}; left out.`);
    return undefined;
  }

  public add(clause: Clause): void {
    if (!isChild(this.plan, clause)) this.main.push(clause.condition);
    else this.child.set(clause.level, [...(this.child.get(clause.level) ?? []), clause.condition]);
  }
}

const unknownTypeMessage = (path: string): string =>
  `the type of ${path} isn't known, so its value is written as text. Pass --target-org to check it.`;

async function filterItemClause(
  conversion: Conversion,
  item: ReportFilterItem,
  number: number,
): Promise<Clause | undefined> {
  const element = `filter ${number} (${item.column})`;
  if (item.columnToColumn) {
    conversion.warn('column-to-column', element, "compares two columns, which SOQL can't; left out.");
    return undefined;
  }
  const resolved = await conversion.resolve(item.column, element);
  if (!resolved) return undefined;
  const result = filterCondition(pathIn(conversion.plan, resolved), resolved.type, item.operator, item.value);
  if ('gap' in result) {
    conversion.warn(result.gap, element, `${result.reason}; left out.`);
    return undefined;
  }
  if (resolved.type === undefined && (item.value ?? '') !== '') {
    conversion.warn('field-type', element, unknownTypeMessage(resolved.path));
  }
  return { level: resolved.level, condition: result.condition };
}

/** The report's filter conditions, combined by its filter logic. */
export async function addFilterClauses(conversion: Conversion): Promise<void> {
  const { report, plan } = conversion;
  const conditions = new Map<number, Clause | undefined>();
  for (const [index, item] of (report.filter?.criteriaItems ?? []).entries()) {
    // eslint-disable-next-line no-await-in-loop -- describes are cached, and warnings keep their order
    conditions.set(index + 1, await filterItemClause(conversion, item, index + 1));
  }
  const logic = report.filter?.booleanFilter;
  const parsed = logic ? parseBooleanFilter(logic) : undefined;
  if (logic && !parsed) {
    conversion.warn(
      'filter-logic',
      'filter logic',
      `"${logic}" couldn't be read, so no filter conditions were converted.`,
    );
    return;
  }
  if (!parsed || parsed.pureAnd) {
    // No logic, or logic that only ANDs: each condition that converted applies on its own.
    for (const clause of conditions.values()) if (clause) conversion.add(clause);
    return;
  }
  const used = [...parsed.numbers];
  const blocked = used.filter((number) => {
    const clause = conditions.get(number);
    return !clause || isChild(plan, clause);
  });
  if (blocked.length > 0) {
    conversion.warn(
      'filter-logic',
      'filter logic',
      `"${logic ?? ''}" uses condition${blocked.length > 1 ? 's' : ''} ${blocked.join(', ')}, which couldn't be converted into the main query, so every filter condition was left out rather than changing which records match.`,
    );
    return;
  }
  const rendered = new Map(used.map((number) => [number, conditions.get(number)?.condition ?? '']));
  // Parenthesized, because SOQL won't mix AND and OR without parentheses.
  conversion.main.push(`(${renderBooleanFilter(parsed, rendered)})`);
}

/** The report's date range. */
export async function addTimeFrameClauses(conversion: Conversion): Promise<void> {
  const timeFrame = conversion.report.timeFrameFilter;
  if (!timeFrame) return;
  const element = `time frame (${timeFrame.dateColumn})`;
  const resolved = await conversion.resolve(timeFrame.dateColumn, element);
  if (!resolved) return;
  const field = pathIn(conversion.plan, resolved);
  if (/^INTERVAL_CUSTOM$/i.test(timeFrame.interval)) {
    // A date range on a datetime field means whole days in the running user's time zone.
    const target = resolved.type === 'datetime' ? `DAY_ONLY(${field})` : field;
    for (const [raw, operator] of [
      [timeFrame.startDate, '>='],
      [timeFrame.endDate, '<='],
    ] as const) {
      if (!raw) continue;
      const date = isoDate(raw);
      if (date) conversion.add({ level: resolved.level, condition: `${target} ${operator} ${date}` });
      else conversion.warn('value', element, `the date "${raw}" couldn't be read; that end of the range was left out.`);
    }
    return;
  }
  const literals = intervalLiterals(timeFrame.interval);
  if (!literals) {
    conversion.warn('value', element, `the interval ${timeFrame.interval} isn't known; left out.`);
    return;
  }
  const parts = literals.map((literal) => `${field} = ${literal}`);
  conversion.add({ level: resolved.level, condition: parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})` });
}

async function scopeTemplate(conversion: Conversion, scope: string): Promise<string | null | undefined> {
  const { plan, resolver } = conversion;
  if (plan.standard) return plan.standard.scopes[scope];
  if (scope !== 'user') return undefined;
  // On a custom report type, "My" is the base object's owner.
  const base = await resolver.describeObject(plan.levels[0].object);
  if (base?.complete && !base.fields.has('ownerid')) return undefined;
  return `${prefixFor(plan, 0)}OwnerId = {userId}`;
}

/** The report's scope, with the running user's ID for "My". */
export async function addScopeClause(conversion: Conversion): Promise<void> {
  const scope = conversion.report.scope;
  if (!scope || /^(organization|org)$/i.test(scope)) return;
  const template = await scopeTemplate(conversion, scope);
  if (template === null) return;
  if (template === undefined) {
    conversion.warn('scope', 'scope', `the "${scope}" scope has no SOQL equivalent, so no owner condition was added.`);
    return;
  }
  if (!template.includes('{userId}')) {
    conversion.main.push(template);
    return;
  }
  const user: RunningUser | undefined = await conversion.resolver.runningUser?.();
  if (!user) {
    conversion.warn(
      'scope',
      'scope',
      `the "${scope}" scope needs the running user's ID; pass --target-org. No owner condition was added.`,
    );
    return;
  }
  conversion.main.push(template.replace('{userId}', `'${escapeString(user.id)}'`));
  conversion.notices.push(
    `OwnerId is the ID of ${user.username} (${user.id}), from the report's "${scope}" scope. The query returns that user's records.`,
  );
}

/** Report-type options such as an Opportunity report's `open` and `probability`. */
export function addParamClauses(conversion: Conversion): void {
  for (const param of conversion.report.params) {
    // `co` is on every report, whatever its settings, and doesn't change the rows.
    if (param.name === 'co') continue;
    const handlers = conversion.plan.standard?.params[param.name];
    const condition = handlers && param.value in handlers ? handlers[param.value] : undefined;
    if (condition === undefined) {
      conversion.warn(
        'other',
        `param ${param.name}=${param.value}`,
        'this report-type option has no SOQL equivalent here; left out.',
      );
    } else if (condition !== null) {
      conversion.main.push(condition);
    }
  }
}

/** A semi-join compares an ID or lookup field of the FROM object: `Account.Id` becomes `AccountId`. */
function semiJoinField(path: string): string {
  const parentId = /^([^.]+)\.Id$/i.exec(path);
  if (!parentId) return path;
  return /__r$/i.test(parentId[1]) ? parentId[1].replace(/__r$/i, '__c') : `${parentId[1]}Id`;
}

async function crossFilterClause(
  conversion: Conversion,
  cross: ReportCrossFilter,
  element: string,
): Promise<string | undefined> {
  const { plan, resolver } = conversion;
  const primary = await conversion.resolve(cross.primaryTableColumn, element);
  if (!primary) return undefined;
  if (isChild(plan, primary)) {
    conversion.warn('cross-filter', element, 'its column is in a child subquery; left out.');
    return undefined;
  }
  const related = await resolver.describeObject(cross.relatedTable);
  const joinColumn = cross.relatedTableJoinColumn;
  const joinField =
    [...(related?.fields.values() ?? [])].find(
      (field) =>
        sameName(field.name, joinColumn) ||
        (field.relationshipName !== undefined && sameName(field.relationshipName, joinColumn)),
    )?.name ?? (/__c$/i.test(joinColumn) ? joinColumn : `${joinColumn}Id`);
  const inner: string[] = [];
  for (const item of cross.criteriaItems) {
    // eslint-disable-next-line no-await-in-loop -- describes are cached
    const type = await fieldType(resolver, cross.relatedTable, item.column);
    const result = filterCondition(item.column, type, item.operator, item.value);
    if ('gap' in result) {
      conversion.warn(
        'cross-filter',
        element,
        `its condition on ${item.column}: ${result.reason}; the whole cross filter was left out.`,
      );
      return undefined;
    }
    if (type === undefined && (item.value ?? '') !== '') {
      conversion.warn('field-type', element, unknownTypeMessage(`${cross.relatedTable}.${item.column}`));
    }
    inner.push(result.condition);
  }
  const where = inner.length > 0 ? ` WHERE ${inner.join(' AND ')}` : '';
  const operator = /^without$/i.test(cross.operation) ? 'NOT IN' : 'IN';
  return `${semiJoinField(pathIn(plan, primary))} ${operator} (SELECT ${joinField} FROM ${cross.relatedTable}${where})`;
}

/** Cross filters, as semi- and anti-joins. SOQL allows two per query. */
export async function addCrossFilterClauses(conversion: Conversion): Promise<void> {
  for (const [index, cross] of conversion.report.crossFilters.entries()) {
    const element = `cross filter ${index + 1} (${cross.operation} ${cross.relatedTable})`;
    if (index >= 2) {
      conversion.warn('cross-filter', element, 'SOQL allows only two of these subqueries; left out.');
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- describes are cached, and warnings keep their order
    const clause = await crossFilterClause(conversion, cross, element);
    if (clause) conversion.main.push(clause);
  }
}

/** Warnings for the report features that have no SOQL equivalent at all. */
export function warnUnconvertible(conversion: Conversion): void {
  const { report } = conversion;
  if (report.aggregates.length > 0) {
    const plural = report.aggregates.length > 1;
    conversion.warn(
      'summary-formula',
      'summary formulas',
      `${report.aggregates.join(', ')} ${plural ? 'are summary formulas' : 'is a summary formula'}; left out.`,
    );
  }
  const hierarchy = [
    [report.roleHierarchyFilter, 'role hierarchy filter'],
    [report.territoryHierarchyFilter, 'territory hierarchy filter'],
    [report.userFilter, 'user filter'],
  ] as const;
  for (const [value, label] of hierarchy) {
    if (value) conversion.warn('hierarchy-filter', label, `the ${label} (${value}) has no SOQL equivalent; left out.`);
  }
  if (report.historical) {
    conversion.warn('historical', 'historical selector', 'historical trending has no SOQL equivalent; left out.');
  }
  if (report.dataCategoryFilters) {
    conversion.warn('other', 'data category filters', 'data category filters have no SOQL equivalent here; left out.');
  }
  if (report.division) conversion.warn('other', 'division', `the division filter (${report.division}) was left out.`);
  if (report.currency) {
    conversion.warn('other', 'currency', `amounts are in the org's currencies, not converted to ${report.currency}.`);
  }
}
