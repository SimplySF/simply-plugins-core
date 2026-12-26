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

import fs from 'node:fs';
import { pipeline as pipelineCallback, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parse } from 'csv-parse';
import { stringify } from 'csv-stringify';
import { SfError, type Connection } from '@salesforce/core';
import { queryRecords, streamBulkQuery } from '@simplysf/simply-core';
import { COLUMN_DELIMITERS, type ColumnDelimiter, type CsvRecord, type LineEnding } from './csvFormat.js';
import { DEFAULT_POLL_INTERVAL, DEFAULT_WAIT_TIMEOUT } from './importRecordUtils.js';

/**
 * The APIs `exportRecords` can query through. `auto` is `queryRecords`'s rule: REST at or under 2,000
 * rows, Bulk API 2.0 above.
 */
export const EXPORT_APIS = ['auto', 'rest', 'bulk2'] as const;

/** An API `exportRecords` can query through. See {@link EXPORT_APIS}. */
export type ExportApi = (typeof EXPORT_APIS)[number];

export type ExportRecordsOptions = {
  /** Defaults to `auto`. */
  api?: ExportApi;
  /** Include deleted and archived records. */
  scanAll?: boolean;
  /** Defaults to `COMMA`. */
  columnDelimiter?: ColumnDelimiter;
  /** Defaults to `LF`. */
  lineEnding?: LineEnding;
  /** How long to wait for a Bulk job, in milliseconds. Defaults to 30 minutes. */
  waitTimeout?: number;
  /** How often to poll a Bulk job, in milliseconds. Defaults to 5 seconds. */
  pollInterval?: number;
};

export type ExportRecordsResult = {
  /** The Bulk API 2.0 job, when `api` was `bulk2`. */
  jobId?: string;
  recordCount: number;
  /** The CSV's header, in order. */
  columns: string[];
};

/** Functions that return a field under its own name when the query gives no alias. */
const FIELD_PRESERVING_FUNCTIONS = new Set(['tolabel', 'convertcurrency', 'format']);

/**
 * Split text on a character at the top level only: not inside parentheses or single-quoted strings.
 *
 * @param text - The text.
 * @param separator - The character to split on.
 * @returns The pieces, untrimmed.
 */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '\\') index++;
      else if (char === "'") quoted = false;
    } else if (char === "'") quoted = true;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (char === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * The CSV columns a query produces, in `SELECT` order, named as Salesforce names them: a field by its
 * path (`Owner.Name`), an aliased expression by its alias, `toLabel`/`convertCurrency`/`FORMAT` of a
 * field by the field, and any other unaliased expression as `expr0`, `expr1`, ….
 *
 * Read from the query rather than the first record, because a REST record with a null parent has no
 * `Owner.Name` key at all, and the header would lose the column.
 *
 * @param soql - The query.
 * @returns The column names.
 * @throws {SfError} `SubqueryNotSupportedError` for a parent-to-child subquery, `TypeofNotSupportedError`
 * for `TYPEOF`, and `InvalidQueryError` when there's no top-level `SELECT … FROM`.
 */
export function selectColumns(soql: string): string[] {
  const select = /^\s*SELECT\s+/i.exec(soql);
  if (!select) {
    throw new SfError('The query must start with SELECT.', 'InvalidQueryError');
  }

  // Find the top-level FROM: the first one outside parentheses and strings.
  const body = soql.slice(select[0].length);
  let depth = 0;
  let quoted = false;
  let fromIndex = -1;
  for (let index = 0; index < body.length; index++) {
    const char = body[index];
    if (quoted) {
      if (char === '\\') index++;
      else if (char === "'") quoted = false;
    } else if (char === "'") quoted = true;
    else if (char === '(') depth++;
    else if (char === ')') depth--;
    else if (depth === 0 && /^\sFROM\s/i.test(body.slice(index, index + 6))) {
      fromIndex = index;
      break;
    }
  }
  if (fromIndex === -1) {
    throw new SfError('The query has no FROM clause.', 'InvalidQueryError');
  }

  let expressionCount = 0;
  return splitTopLevel(body.slice(0, fromIndex), ',').map((raw) => {
    const item = raw.trim();

    if (item.startsWith('(')) {
      throw new SfError(`A subquery can't be written as CSV columns: ${item}`, 'SubqueryNotSupportedError', [
        'Export the child object with its own query, filtering on the parent ID.',
      ]);
    }
    if (/^TYPEOF\b/i.test(item)) {
      throw new SfError("A TYPEOF clause can't be written as CSV columns.", 'TypeofNotSupportedError');
    }

    const call = /^(\w+)\s*\(([^)]*)\)\s*(\w+)?$/.exec(item);
    if (!call) {
      return item; // a field or relationship path
    }
    const [, fn, argument, alias] = call;
    if (alias) {
      return alias;
    }
    if (FIELD_PRESERVING_FUNCTIONS.has(fn.toLowerCase())) {
      return argument.trim();
    }
    return `expr${expressionCount++}`;
  });
}

/**
 * Pick each column's value out of a record, matching names case-insensitively: the API returns
 * `Name` even when the query said `name`.
 *
 * @param record - A flat, string-valued record.
 * @param columns - The columns, in order.
 * @returns The row for the CSV writer.
 */
function toRow(record: CsvRecord, columns: readonly string[]): string[] {
  const byLowerName = new Map(Object.entries(record).map(([name, value]) => [name.toLowerCase(), value]));
  return columns.map((column) => byLowerName.get(column.toLowerCase()) ?? '');
}

/**
 * Run a query and write its results to a CSV file, through the chosen API.
 *
 * The file matches `sf data export bulk`'s: dotted relationship columns, and an empty cell for null.
 * `rest` and `auto` go through `queryRecords`, which costs one `COUNT()` request before the query;
 * `bulk2` skips it.
 *
 * @param connection - The org connection.
 * @param soql - The query. Subqueries and `TYPEOF` are rejected, since they have no CSV form.
 * @param outputPath - The file to write.
 * @param options - The API, deleted-record handling, CSV format, and Bulk polling.
 * @returns The record count, the columns, and the Bulk job ID if there was one.
 * @throws {SfError} From {@link selectColumns}, before any request.
 */
export async function exportRecords(
  connection: Connection,
  soql: string,
  outputPath: string,
  options: ExportRecordsOptions = {},
): Promise<ExportRecordsResult> {
  const columns = selectColumns(soql);
  const polling = {
    pollInterval: options.pollInterval ?? DEFAULT_POLL_INTERVAL,
    pollTimeout: options.waitTimeout ?? DEFAULT_WAIT_TIMEOUT,
  };

  let jobId: string | undefined;
  let records: AsyncIterable<CsvRecord>;
  if (options.api === 'bulk2') {
    const result = await streamBulkQuery(connection, soql, { scanAll: options.scanAll, ...polling });
    jobId = result.jobId;
    // Not pipe(), which would leave a failed result page uncaught.
    records = pipelineCallback(result.stream, parse({ columns: true }), () => undefined) as AsyncIterable<CsvRecord>;
  } else {
    records = queryRecords(connection, soql, {
      scanAll: options.scanAll,
      ...polling,
      // Forcing REST: no result is ever big enough to switch to Bulk.
      ...(options.api === 'rest' ? { bulkThreshold: Number.MAX_SAFE_INTEGER } : {}),
    });
  }

  let recordCount = 0;
  async function* rows(): AsyncGenerator<string[]> {
    for await (const record of records) {
      recordCount++;
      yield toRow(record, columns);
    }
  }

  await pipeline(
    Readable.from(rows()),
    stringify({
      header: true,
      columns,
      delimiter: COLUMN_DELIMITERS[options.columnDelimiter ?? 'COMMA'],
      // eslint-disable-next-line camelcase -- csv-stringify's option name
      record_delimiter: options.lineEnding === 'CRLF' ? 'windows' : 'unix',
    }),
    fs.createWriteStream(outputPath),
  );

  return { jobId, recordCount, columns };
}
