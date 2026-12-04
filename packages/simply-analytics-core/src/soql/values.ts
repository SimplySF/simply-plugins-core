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

import type { FieldType } from '../schema.js';

/** A condition, or why there's none. */
export type ConditionResult = { condition: string } | { gap: 'operator' | 'value'; reason: string };

const NUMERIC_TYPES = new Set(['int', 'double', 'currency', 'percent', 'long']);
const DATE_LITERAL = /^[A-Z][A-Z_]*(?::\d+)?$/;

/** Escapes a SOQL string literal's contents. */
export const escapeString = (value: string): string => value.replace(/[\\']/g, (char) => `\\${char}`);

const quote = (value: string): string => `'${escapeString(value)}'`;

// Inside LIKE, % and _ are wildcards and must be escaped to match themselves. One pass over every
// special character, so no escape is ever escaped again.
const escapeLike = (value: string): string => value.replace(/[\\'%_]/g, (char) => `\\${char}`);

/** Converts a date as reports store it (`M/D/YYYY`, or already `YYYY-MM-DD`) to `YYYY-MM-DD`. */
export function isoDate(value: string): string | undefined {
  const parts =
    /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/.exec(value)?.groups ??
    /^(?<month>\d{1,2})\/(?<day>\d{1,2})\/(?<year>\d{4})$/.exec(value)?.groups;
  if (!parts) return undefined;
  const { year, month, day } = parts;
  // A date that does not exist, such as 2/30/2026, is refused rather than passed on to fail in the query.
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return undefined;
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
}

type Formatted = { field: string; value: string } | { error: string };

/**
 * Formats one value for a field of `type`. A datetime compared with a date (as reports do) is
 * wrapped in `DAY_ONLY`, which uses the running user's time zone, as the report does.
 */
function formatValue(field: string, type: FieldType | undefined, raw: string): Formatted {
  const value = raw.trim();
  if (type === 'boolean') {
    const lower = value.toLowerCase();
    if (lower === '1' || lower === 'true') return { field, value: 'TRUE' };
    if (lower === '0' || lower === 'false') return { field, value: 'FALSE' };
    return { error: `"${value}" isn't a checkbox value` };
  }
  if (type === 'date' || type === 'datetime') {
    if (DATE_LITERAL.test(value)) return { field, value };
    const date = isoDate(value);
    if (date) return { field: type === 'datetime' ? `DAY_ONLY(${field})` : field, value: date };
    return type === 'date'
      ? { error: `"${value}" isn't a date this can read` }
      : { error: `"${value}" is a date and time in the report's time zone, which the report doesn't record` };
  }
  if (type !== undefined && NUMERIC_TYPES.has(type)) {
    return /^-?\d+(?:\.\d+)?$/.test(value) ? { field, value } : { error: `"${value}" isn't a number` };
  }
  return { field, value: quote(value) };
}

const COMPARISONS: Record<string, string> = {
  lessThan: '<',
  greaterThan: '>',
  lessOrEqual: '<=',
  greaterOrEqual: '>=',
};

/** Splits a report filter value into its comma-separated values. */
const splitValues = (value: string): string[] =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

function equalsCondition(
  field: string,
  type: FieldType | undefined,
  negate: boolean,
  values: string[],
): ConditionResult {
  if (values.length === 0) return { condition: `${field} ${negate ? '!=' : '='} null` };
  const formatted = values.map((value) => formatValue(field, type, value));
  const failed = formatted.find((result): result is { error: string } => 'error' in result);
  if (failed) return { gap: 'value', reason: failed.error };
  const ok = formatted as Array<{ field: string; value: string }>;
  const operator = negate ? '!=' : '=';
  if (ok.length === 1) return { condition: `${ok[0].field} ${operator} ${ok[0].value}` };
  const hasDateLiteral =
    (type === 'date' || type === 'datetime') && ok.some((result) => DATE_LITERAL.test(result.value));
  if (hasDateLiteral || ok.some((result) => result.field !== ok[0].field)) {
    // Date literals can't go in an IN list, and neither can a mix of DAY_ONLY and the bare field.
    const parts = ok.map((result) => `${result.field} ${operator} ${result.value}`);
    return { condition: `(${parts.join(negate ? ' AND ' : ' OR ')})` };
  }
  return { condition: `${ok[0].field} ${negate ? 'NOT IN' : 'IN'} (${ok.map((result) => result.value).join(', ')})` };
}

function comparisonCondition(
  field: string,
  type: FieldType | undefined,
  operator: string,
  values: string[],
): ConditionResult {
  if (values.length !== 1) {
    return { gap: 'operator', reason: `"${operator}" with ${values.length === 0 ? 'no value' : 'several values'}` };
  }
  let value = values[0];
  // A date filter on a datetime field is stored as that day's midnight, in the saving user's time
  // zone. ">= midnight" and "< midnight" are whole-day comparisons, which DAY_ONLY expresses
  // exactly; the other comparisons with a time stay gaps.
  const midnight = /^(\d{1,2}\/\d{1,2}\/\d{4}) 12:00 AM$/i.exec(value);
  if (type === 'datetime' && midnight && (operator === 'greaterOrEqual' || operator === 'lessThan'))
    value = midnight[1];
  const result = formatValue(field, type, value);
  if ('error' in result) return { gap: 'value', reason: result.error };
  return { condition: `${result.field} ${COMPARISONS[operator]} ${result.value}` };
}

function likeCondition(field: string, operator: string, values: string[]): ConditionResult {
  if (values.length === 0) return { gap: 'value', reason: `"${operator}" with no value` };
  const pattern = (value: string): string =>
    operator === 'startsWith' ? `'${escapeLike(value)}%'` : `'%${escapeLike(value)}%'`;
  if (operator === 'notContain') {
    const parts = values.map((value) => `(NOT ${field} LIKE ${pattern(value)})`);
    return { condition: parts.length === 1 ? parts[0] : `(${parts.join(' AND ')})` };
  }
  const parts = values.map((value) => `${field} LIKE ${pattern(value)}`);
  return { condition: parts.length === 1 ? parts[0] : `(${parts.join(' OR ')})` };
}

/**
 * Converts one report filter condition into SOQL.
 *
 * @param field The SOQL field path.
 * @param type The field's type, or `undefined` if unknown (then the value is written as text).
 */
export function filterCondition(
  field: string,
  type: FieldType | undefined,
  operator: string,
  rawValue: string | undefined,
): ConditionResult {
  const values = splitValues(rawValue ?? '');
  if (operator === 'equals' || operator === 'notEqual')
    return equalsCondition(field, type, operator === 'notEqual', values);
  if (operator in COMPARISONS) return comparisonCondition(field, type, operator, values);
  if (operator === 'contains' || operator === 'notContain' || operator === 'startsWith') {
    return likeCondition(field, operator, values);
  }
  if (operator === 'includes' || operator === 'excludes') {
    if (values.length === 0) return { gap: 'value', reason: `"${operator}" with no value` };
    return { condition: `${field} ${operator.toUpperCase()} (${values.map(quote).join(', ')})` };
  }
  return { gap: 'operator', reason: `the "${operator}" operator has no SOQL equivalent` };
}
