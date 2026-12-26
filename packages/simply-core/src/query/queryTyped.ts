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

import { pipeline } from 'node:stream';
import { parse } from 'csv-parse';
import { SfError, type Connection } from '@salesforce/core';
import { streamBulkQuery } from '../bulk/streamBulkQuery.js';
import { resolveField, type ResolvedField } from './fieldTypes.js';
import { iterateRestRecords } from './iterateRestRecords.js';
import { DEFAULT_BULK_THRESHOLD, type QueryRecordsOptions } from './queryRecords.js';
import { fitsInRest, readSoqlClauses, type SoqlClauses } from './soqlClauses.js';

export type QueryTypedOptions = QueryRecordsOptions & {
  /**
   * The API to query through. `auto`, the default, uses REST up to `bulkThreshold` rows and for
   * queries Bulk API 2.0 can't run, and Bulk API 2.0 otherwise.
   */
  api?: 'auto' | 'rest' | 'bulk2';
};

const NUMBER_TYPES = new Set(['int', 'long', 'double', 'currency', 'percent']);

/** Field types Bulk API 2.0 can't return. */
const REST_ONLY_TYPES = new Set(['address', 'location', 'base64']);

/** A datetime as either API writes it. */
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:?00)$/;

/** Words that can follow an object name in FROM without being its alias. */
const NOT_AN_ALIAS = /^(?:AS|USING|WHERE|WITH|GROUP|ORDER|LIMIT|OFFSET|FOR|ALL)$/i;

/**
 * Write a datetime as `Date#toISOString` does, so both APIs give the same text.
 *
 * @param text - The datetime, in UTC.
 * @returns The ISO text.
 */
function toIsoDatetime(text: string): string {
  return new Date(text.replace(/\+00:?00$/, 'Z')).toISOString();
}

/**
 * Give a REST value the documented shape: no `attributes`, ISO datetimes, and `null` for a parent
 * whose selected fields are all null.
 *
 * @param connection - The org connection.
 * @param value - The value.
 * @param isDatetime - Tells whether the field holding the value is a datetime. Asked only for text
 * that looks like one.
 * @returns The normalized value.
 */
async function normalizeRestValue(
  connection: Connection,
  value: unknown,
  isDatetime: () => Promise<boolean>,
): Promise<unknown> {
  if (typeof value === 'string') {
    return DATETIME.test(value) && (await isDatetime()) ? toIsoDatetime(value) : value;
  }
  if (Array.isArray(value)) {
    return Promise.all(
      value.map((item: unknown) =>
        // A child record stays a record, even when its fields are all null.
        typeof item === 'object' && item !== null && 'attributes' in item
          ? normalizeRestRecord(connection, item as Record<string, unknown>)
          : normalizeRestValue(connection, item, isDatetime),
      ),
    );
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (!('attributes' in value)) {
    // A child subquery's page, or a compound field such as an address.
    const entries = Object.entries(value).map(async ([key, item]) => [
      key,
      await normalizeRestValue(connection, item, isDatetime),
    ]);
    return Object.fromEntries((await Promise.all(entries)) as Array<[string, unknown]>);
  }

  const record = await normalizeRestRecord(connection, value);
  return Object.values(record).every((item) => item === null) ? null : record;
}

/**
 * Normalize one REST record. See {@link normalizeRestValue}.
 *
 * @param connection - The org connection.
 * @param record - The record, with its `attributes`.
 * @returns The normalized record.
 */
async function normalizeRestRecord(
  connection: Connection,
  record: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const sobject = (record.attributes as { type?: string } | undefined)?.type;
  const normalized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key === 'attributes') {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- only a first datetime waits for a request
    normalized[key] = await normalizeRestValue(connection, value, async () => {
      if (!sobject || sobject === 'AggregateResult') {
        // An aggregate's column has no field to look up.
        return true;
      }
      const field = await resolveField(connection, sobject, [key]);
      return !field || field.type === 'datetime';
    });
  }

  return normalized;
}

/**
 * Convert one Bulk API 2.0 CSV cell.
 *
 * @param text - The cell.
 * @param type - The field's describe type.
 * @returns The JavaScript value.
 */
function decodeCell(text: string, type: string): string | number | boolean | null {
  if (text === '') {
    return null;
  }
  if (type === 'boolean') {
    return text.toLowerCase() === 'true';
  }
  if (NUMBER_TYPES.has(type)) {
    return Number(text);
  }
  return type === 'datetime' ? toIsoDatetime(text) : text;
}

/** How to read a Bulk API 2.0 result: finds a CSV column's field from its header. */
type ColumnLookup = (header: string) => Promise<ResolvedField | undefined>;

/**
 * Work out each selected column's type, before a Bulk API 2.0 job is created.
 *
 * @param connection - The org connection.
 * @param clauses - The query's clauses.
 * @returns The column lookup, or the first selected item Bulk API 2.0 can't return as a typed value.
 */
async function readColumnTypes(
  connection: Connection,
  clauses: SoqlClauses,
): Promise<{ lookup: ColumnLookup } | { unsupported: string }> {
  const [, sobject, secondWord] = /^FROM\s+(\w+)(?:\s+(?:AS\s+)?(\w+))?/i.exec(clauses.source) ?? [];
  if (!sobject) {
    return { unsupported: clauses.source };
  }
  const ownNames = [sobject, NOT_AN_ALIAS.test(secondWord ?? '') ? undefined : secondWord].map((name) =>
    name?.toLowerCase(),
  );
  const resolve = (path: string): Promise<ResolvedField | undefined> => {
    const segments = path.split('.').map((segment) => segment.trim());
    // `Account.Name` and `a.Name` are both the object's own field in `FROM Account a`.
    const isOwn = segments.length > 1 && ownNames.includes(segments[0].toLowerCase());
    return resolveField(connection, sobject, isOwn ? segments.slice(1) : segments);
  };

  const columns = new Map<string, ResolvedField>();
  for (const item of clauses.items) {
    if (/^FIELDS\s*\(/i.test(item)) {
      continue; // looked up from the header instead
    }

    const call = /^(toLabel|convertCurrency|FORMAT)\s*\(\s*([\w.]+)\s*\)\s*(\w+)?$/i.exec(item);
    const path = call ? call[2] : item;
    // eslint-disable-next-line no-await-in-loop -- later fields usually reuse the first one's describe
    const field = /^[\w.\s]+$/.test(path) ? await resolve(path) : undefined;
    if (!field || REST_ONLY_TYPES.has(field.type)) {
      return { unsupported: item };
    }

    const alias = call?.[3];
    const column = {
      path: alias ? [alias] : field.path,
      // toLabel() and FORMAT() always return text.
      type: call && call[1].toLowerCase() !== 'convertcurrency' ? 'string' : field.type,
    };
    columns.set((alias ?? path).toLowerCase(), column);
    columns.set(column.path.join('.').toLowerCase(), column);
  }

  return { lookup: async (header) => columns.get(header.toLowerCase()) ?? (await resolve(header)) };
}

/**
 * Set a value in a record, creating the parents on its path.
 *
 * @param record - The record to change.
 * @param path - The path, such as `['Owner', 'Name']`.
 * @param value - The value.
 */
function setPath(record: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let target = record;
  for (const segment of path.slice(0, -1)) {
    target[segment] ??= {};
    target = target[segment] as Record<string, unknown>;
  }
  target[path[path.length - 1]] = value;
}

/**
 * Replace each parent whose fields are all null with `null`, as REST returns a missing parent.
 *
 * @param record - The record to change.
 */
function collapseNullParents(record: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'object' && value !== null) {
      collapseNullParents(value as Record<string, unknown>);
      if (Object.values(value).every((item) => item === null)) {
        record[key] = null;
      }
    }
  }
}

/**
 * Run a query through Bulk API 2.0 and yield typed records.
 *
 * @param connection - The org connection.
 * @param soql - The query.
 * @param lookup - Finds each column's field.
 * @param options - The query options.
 * @yields Each record.
 */
async function* iterateBulkRecords(
  connection: Connection,
  soql: string,
  lookup: ColumnLookup,
  options: QueryTypedOptions,
): AsyncGenerator<Record<string, unknown>> {
  const { stream } = await streamBulkQuery(connection, soql, options);
  // pipeline(), not pipe(), so a failed result page reaches the caller's loop as an error.
  const rows = pipeline(stream, parse(), () => undefined) as AsyncIterable<string[]>;

  let columns: ResolvedField[] | undefined;
  for await (const row of rows) {
    if (!columns) {
      columns = await Promise.all(
        row.map(async (header) => {
          const field = await lookup(header);
          if (!field) {
            throw new SfError(`Can't tell the type of the column ${header}.`, 'UnknownFieldTypeError', [
              'Run the query with api: "rest".',
            ]);
          }
          return field;
        }),
      );
      continue;
    }

    const record: Record<string, unknown> = {};
    for (const [index, { path, type }] of columns.entries()) {
      setPath(record, path, decodeCell(row[index], type));
    }
    collapseNullParents(record);
    yield record;
  }
}

/**
 * Run a SOQL query and yield records with JavaScript values, the same whichever API runs it.
 *
 * Checkboxes are booleans, numbers are numbers, empty fields are `null`, and datetimes are ISO text
 * in UTC. Parent fields are nested: `Owner.Name` is `record.Owner.Name`, and `Owner` is `null` when
 * every selected field of it is. Results are streamed, so memory doesn't grow with the result.
 *
 * `auto` runs a `SELECT COUNT()` version of the query first. Bulk API 2.0 returns text, so its fields'
 * types come from describing each object in the query, once per connection.
 *
 * @typeParam T - The record's shape. This is the caller's claim; it isn't checked at run time.
 * @param connection - The org connection.
 * @param soql - The query.
 * @param options - The API, and the options `queryRecords` takes.
 * @yields Each record.
 * @throws {SfError} `InvalidQueryError` when the query has no `FROM`, and `BulkQueryNotSupportedError`
 * when `api` is `bulk2` and Bulk API 2.0 can't run the query. Both come before the query is run.
 */
export async function* queryTyped<T = Record<string, unknown>>(
  connection: Connection,
  soql: string,
  options: QueryTypedOptions = {},
): AsyncGenerator<T> {
  const api = options.api ?? 'auto';
  const clauses = readSoqlClauses(soql);
  if (!clauses) {
    throw new SfError(`The query has no FROM clause: ${soql}`, 'InvalidQueryError');
  }
  if (api === 'bulk2' && clauses.restOnly) {
    throw new SfError("Bulk API 2.0 can't run this query.", 'BulkQueryNotSupportedError', [
      'Aggregates, GROUP BY, OFFSET, TYPEOF, and child subqueries need the REST API.',
    ]);
  }

  const useRest =
    api === 'rest' ||
    clauses.restOnly ||
    (api === 'auto' &&
      (await fitsInRest(connection, clauses, options.bulkThreshold ?? DEFAULT_BULK_THRESHOLD, options.scanAll)));

  if (!useRest) {
    const types = await readColumnTypes(connection, clauses);
    if ('lookup' in types) {
      yield* iterateBulkRecords(connection, soql, types.lookup, options) as AsyncGenerator<T>;
      return;
    }
    if (api === 'bulk2') {
      throw new SfError(
        `Bulk API 2.0 can't return this as a typed value: ${types.unsupported}`,
        'BulkQueryNotSupportedError',
        ['Leave it out, or run the query with api: "rest".'],
      );
    }
  }

  for await (const record of iterateRestRecords(connection, soql, options.scanAll)) {
    yield (await normalizeRestRecord(connection, record)) as T;
  }
}
