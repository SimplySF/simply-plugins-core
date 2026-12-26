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

import { pipeline, Readable } from 'node:stream';
import { SfError, type Connection } from '@salesforce/core';
import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify';
import type { CsvRecord } from './csvFormat.js';
import type { ImportRecordError, ImportRecordResult, ImportRecordsOptions } from './importTypes.js';
import {
  bulkOperation,
  columnsOf,
  DEFAULT_POLL_INTERVAL,
  DEFAULT_WAIT_TIMEOUT,
  errorMessage,
  parseBulkError,
  toBulkRecord,
  tryEncode,
} from './importRecordUtils.js';

/** The slice of a jsforce Bulk API v2 ingest job this module uses. */
type V2Job = {
  readonly id: string;
  open(): Promise<unknown>;
  uploadData(input: Readable): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
  poll(interval: number, timeout: number): Promise<void>;
  getAllResults(): Promise<{
    successfulResults: CsvRecord[];
    failedResults: CsvRecord[];
    unprocessedRecords: CsvRecord[] | string;
  }>;
};

/** How many rows are read ahead to find the upload's columns, before the rest are streamed. */
const HEADER_ROWS = 2000;

/** The columns Bulk API v2 adds to each result row. */
const RESULT_COLUMNS = new Set(['sf__Id', 'sf__Created', 'sf__Error']);

/**
 * A result row without the `sf__` columns, which is the input row the API was sent.
 *
 * @param row - The result row.
 * @returns The input columns.
 */
function inputColumns(row: CsvRecord): CsvRecord {
  return Object.fromEntries(Object.entries(row).filter(([column]) => !RESULT_COLUMNS.has(column)));
}

/** Finds the caller's record behind a result row, by the row's content. */
class InputIndex<R> {
  private readonly byContent = new Map<string, R[]>();

  /**
   * A row's content, whatever its column order. Blank cells are left out, since a result row has every
   * column of the upload and an input row may not.
   *
   * @param row - The row.
   * @returns The key.
   */
  private static keyOf(row: CsvRecord): string {
    const cells = Object.entries(row).filter(([, text]) => text !== '');
    return JSON.stringify(cells.sort(([a], [b]) => (a < b ? -1 : 1)));
  }

  /**
   * @param row - The row uploaded.
   * @param record - The caller's record.
   */
  public add(row: CsvRecord, record: R): void {
    const key = InputIndex.keyOf(row);
    const records = this.byContent.get(key);
    if (records) records.push(record);
    else this.byContent.set(key, [record]);
  }

  /**
   * Take one record that was uploaded as this row. Identical rows each take a different one.
   *
   * @param row - The result row, without its `sf__` columns.
   * @returns The record, or `undefined` if none matches.
   */
  public take(row: CsvRecord): R | undefined {
    return this.byContent.get(InputIndex.keyOf(row))?.pop();
  }
}

/**
 * The results of records that weren't uploaded.
 *
 * @param notSent - The records and why.
 * @yields One failure per record.
 */
function* notSentResults<R>(
  notSent: Array<{ record: R; errors: ImportRecordError[] }>,
): Generator<ImportRecordResult<R>> {
  for (const { record, errors } of notSent) {
    yield { record, success: false, error: errors[0].message, errors };
  }
}

/**
 * Import records through one Bulk API v2 job. Salesforce chunks the data itself, so there is no
 * batch size.
 *
 * The rows are uploaded as a stream, re-serialized as comma-delimited CSV whatever the input file
 * used. Bulk API v2 returns results unordered but with the input columns, so each result's `record`
 * is the row as the API saw it (only `Id`, for deletes), unless `matchInput` asks for the caller's own.
 * Those are found by comparing rows, so a row the API returns with different text keeps its text copy.
 *
 * A record with a value the API can't take fails without being uploaded.
 *
 * The CSV header is every column found in the first 2,000 rows. A row after that with another column
 * aborts the job, rather than being loaded without it.
 *
 * Unlike the other APIs, a job that doesn't finish within `waitTimeout` throws rather than marking
 * records failed, because its results can't be read until it finishes. The error names the job.
 *
 * @param connection - The org connection.
 * @param records - The records, already validated.
 * @param options - The import options, already validated.
 * @yields One result per record: successes, then failures, then unprocessed records, then records not sent.
 * @throws {SfError} `BulkJobIncompleteError` when the job fails, is aborted, or times out;
 * `UnexpectedColumnError` when a row past the first 2,000 has a column none of those had.
 */
export async function* bulkV2Import<R extends object>(
  connection: Connection,
  records: AsyncIterable<R>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult<R>> {
  const iterator = records[Symbol.asyncIterator]();
  const notSent: Array<{ record: R; errors: ImportRecordError[] }> = [];
  const inputs = options.matchInput ? new InputIndex<R>() : undefined;

  /** The next record's row, skipping records that can't be sent; `undefined` at the end of the input. */
  async function nextRow(): Promise<CsvRecord | undefined> {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- reading a stream in order
      const next = await iterator.next();
      if (next.done) return undefined;
      rowNumber++;
      const encoded = tryEncode(() => toBulkRecord(next.value, options.operation));
      if ('sent' in encoded) {
        inputs?.add(encoded.sent, next.value);
        return encoded.sent;
      }
      notSent.push({ record: next.value, errors: encoded.errors });
    }
  }

  let rowNumber = 0;
  const firstRows: CsvRecord[] = [];
  while (firstRows.length < HEADER_ROWS) {
    // eslint-disable-next-line no-await-in-loop -- reading a stream in order
    const row = await nextRow();
    if (!row) break;
    firstRows.push(row);
  }
  if (firstRows.length === 0) {
    yield* notSentResults(notSent);
    return;
  }
  const columns = columnsOf(firstRows);
  const known = new Set(columns);

  const job = connection.bulk2.createJob({
    object: options.sobject,
    operation: bulkOperation(options.operation),
    externalIdFieldName: options.externalIdField,
    columnDelimiter: 'COMMA',
    lineEnding: 'LF',
  }) as unknown as V2Job;

  await job.open();
  options.onJob?.(job.id);

  let inputError: Error | undefined;
  async function* uploadRows(): AsyncGenerator<CsvRecord> {
    yield* firstRows;
    try {
      for (;;) {
        // eslint-disable-next-line no-await-in-loop -- reading a stream in order
        const row = await nextRow();
        if (!row) return;
        const unexpected = Object.keys(row).find((column) => !known.has(column));
        if (unexpected !== undefined) {
          throw new SfError(
            `Row ${rowNumber} has a ${unexpected} column, which none of the first ${HEADER_ROWS} rows have.`,
            'UnexpectedColumnError',
            ['Give every record the same columns, leaving the ones it has no value for blank.'],
          );
        }
        yield row;
      }
    } catch (error) {
      // End the upload rather than failing it: jsforce doesn't notice an input stream's error and would
      // wait forever. The job is aborted below, before it's closed, so none of these rows are loaded.
      inputError = error instanceof Error ? error : new Error(String(error));
    }
  }

  try {
    await job.uploadData(pipeline(Readable.from(uploadRows()), stringify({ header: true, columns }), () => undefined));
    if (inputError) {
      throw inputError;
    }
    await job.close();
    await job.poll(options.pollInterval ?? DEFAULT_POLL_INTERVAL, options.waitTimeout ?? DEFAULT_WAIT_TIMEOUT);
  } catch (error) {
    if (inputError) {
      await job.abort().catch(() => undefined);
      throw inputError;
    }
    throw new SfError(
      `Bulk API 2.0 job ${job.id} didn't complete: ${errorMessage(error)}`,
      'BulkJobIncompleteError',
      [`Once it finishes, get its results with "sf data bulk results --job-id ${job.id}".`],
      error instanceof Error ? error : undefined,
    );
  }

  const { successfulResults, failedResults, unprocessedRecords } = await job.getAllResults();

  const ownRecord = (row: CsvRecord): R | CsvRecord => {
    const sent = inputColumns(row);
    return inputs?.take(sent) ?? sent;
  };

  for (const row of successfulResults) {
    yield { record: ownRecord(row), success: true, id: row.sf__Id, created: row.sf__Created === 'true' };
  }
  for (const row of failedResults) {
    yield {
      record: ownRecord(row),
      success: false,
      id: row.sf__Id || undefined,
      error: row.sf__Error,
      errors: [parseBulkError(row.sf__Error)],
    };
  }

  const unprocessed: CsvRecord[] =
    typeof unprocessedRecords === 'string'
      ? parse<CsvRecord>(unprocessedRecords, { columns: true, skipEmptyLines: true })
      : unprocessedRecords;
  const message = `Not processed: Bulk API 2.0 job ${job.id} stopped before reaching it.`;
  for (const row of unprocessed) {
    yield {
      record: ownRecord(row),
      success: false,
      error: message,
      errors: [{ code: 'NOT_PROCESSED', message, fields: [] }],
    };
  }

  yield* notSentResults(notSent);
}
