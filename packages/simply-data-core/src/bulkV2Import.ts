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
import type { ImportRecordResult, ImportRecordsOptions } from './importTypes.js';
import {
  bulkOperation,
  columnsOf,
  DEFAULT_POLL_INTERVAL,
  DEFAULT_WAIT_TIMEOUT,
  errorMessage,
  toBulkRecord,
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

/**
 * Import records through one Bulk API v2 job. Salesforce chunks the data itself, so there is no
 * batch size.
 *
 * The rows are uploaded as a stream, re-serialized as comma-delimited CSV whatever the input file
 * used. Bulk API v2 returns results unordered but with the input columns, so each result's `record`
 * is the row as the API saw it (only `Id`, for deletes), not looked up from the input.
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
 * @yields One result per record: successes, then failures, then unprocessed records.
 * @throws {SfError} `BulkJobIncompleteError` when the job fails, is aborted, or times out;
 * `UnexpectedColumnError` when a row past the first 2,000 has a column none of those had.
 */
export async function* bulkV2Import(
  connection: Connection,
  records: AsyncIterable<CsvRecord>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult> {
  const iterator = records[Symbol.asyncIterator]();
  const firstRows: CsvRecord[] = [];
  while (firstRows.length < HEADER_ROWS) {
    // eslint-disable-next-line no-await-in-loop -- reading a stream in order
    const next = await iterator.next();
    if (next.done) break;
    firstRows.push(toBulkRecord(next.value, options.operation));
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
      let rowNumber = firstRows.length;
      for (;;) {
        // eslint-disable-next-line no-await-in-loop -- reading a stream in order
        const next = await iterator.next();
        if (next.done) return;
        rowNumber++;
        const row = toBulkRecord(next.value, options.operation);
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

  for (const row of successfulResults) {
    yield { record: inputColumns(row), success: true, id: row.sf__Id, created: row.sf__Created === 'true' };
  }
  for (const row of failedResults) {
    yield { record: inputColumns(row), success: false, id: row.sf__Id || undefined, error: row.sf__Error };
  }

  const unprocessed: CsvRecord[] =
    typeof unprocessedRecords === 'string'
      ? parse<CsvRecord>(unprocessedRecords, { columns: true, skipEmptyLines: true })
      : unprocessedRecords;
  for (const record of unprocessed) {
    yield { record, success: false, error: `Not processed: Bulk API 2.0 job ${job.id} stopped before reaching it.` };
  }
}
