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

import { SfError, type Connection } from '@salesforce/core';
import { readCsvRecords } from './csvFormat.js';
import { MAX_BATCH_SIZE, type ImportApi, type ImportRecordResult, type ImportRecordsOptions } from './importTypes.js';
import { isDelete } from './importRecordUtils.js';
import { restImport } from './restImport.js';
import { bulkV1Import } from './bulkV1Import.js';
import { bulkV2Import } from './bulkV2Import.js';

/**
 * Check that an import's options make sense together, before any file is read or request is made.
 *
 * @param options - The import options.
 * @throws {SfError} For each combination the APIs can't serve, named so a command can map it to a
 * message: `BatchSizeNotSupportedError`, `InvalidBatchSizeError`, `SerialNotSupportedError`,
 * `MissingExternalIdError`, `ExternalIdNotAllowedError`, `HardDeleteNotSupportedError`.
 */
export function validateImportOptions(options: ImportRecordsOptions): void {
  const { api, batchSize, operation } = options;

  if (batchSize !== undefined) {
    if (api === 'bulk2') {
      throw new SfError(
        'Bulk API 2.0 takes no batch size: Salesforce chunks the data itself.',
        'BatchSizeNotSupportedError',
        ['Use the REST API or Bulk API v1 to control the batch size.'],
      );
    }
    const max = MAX_BATCH_SIZE[api];
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > max) {
      throw new SfError(
        `The batch size for the ${api} API must be a whole number from 1 to ${max}.`,
        'InvalidBatchSizeError',
      );
    }
  }

  if (options.serial && api !== 'bulk') {
    throw new SfError('Serial processing is a Bulk API v1 setting.', 'SerialNotSupportedError', [
      'REST requests already run one at a time; Bulk API 2.0 always processes in parallel.',
    ]);
  }

  if (operation === 'upsert' && !options.externalIdField) {
    throw new SfError('An upsert needs the external ID field to match on.', 'MissingExternalIdError');
  }
  if (operation !== 'upsert' && options.externalIdField) {
    throw new SfError('An external ID field applies only to an upsert.', 'ExternalIdNotAllowedError');
  }

  if (operation === 'hard-delete' && api === 'rest') {
    throw new SfError(
      "The REST API can't hard delete: its deletes go to the Recycle Bin.",
      'HardDeleteNotSupportedError',
      ['Use Bulk API v1 or Bulk API 2.0. Hard delete also needs the "Bulk API Hard Delete" permission.'],
    );
  }
}

/**
 * Check that a file's columns can serve the operation: `update` and the deletes need `Id`, and an
 * upsert needs its external ID field. Headers match case-insensitively, as Salesforce matches them.
 *
 * @param options - The import options.
 * @param columns - The file's header.
 * @throws {SfError} `MissingIdColumnError` or `MissingExternalIdColumnError`.
 */
export function validateImportColumns(options: ImportRecordsOptions, columns: readonly string[]): void {
  const has = (field: string): boolean => columns.some((column) => column.toLowerCase() === field.toLowerCase());

  if ((options.operation === 'update' || isDelete(options.operation)) && !has('Id')) {
    throw new SfError(`An ${options.operation} needs an Id column.`, 'MissingIdColumnError');
  }
  if (options.operation === 'upsert' && options.externalIdField && !has(options.externalIdField)) {
    throw new SfError(
      `An upsert on ${options.externalIdField} needs a ${options.externalIdField} column.`,
      'MissingExternalIdColumnError',
    );
  }
}

/**
 * Estimate the API requests an import makes, for an API budget check before it starts.
 *
 * Counts what's known from the row count alone: one request per REST batch; one per Bulk API v1 batch
 * plus opening and closing the job; and Bulk API 2.0's create, upload, and close. Polling and result
 * downloads aren't counted, since they depend on how long the org takes.
 *
 * @param api - The API.
 * @param rowCount - The rows to import.
 * @param batchSize - The batch size, if not the API's default.
 * @returns The estimated requests.
 */
export function estimateImportRequests(api: ImportApi, rowCount: number, batchSize?: number): number {
  if (api === 'bulk2') {
    return 3;
  }
  const batches = Math.ceil(rowCount / (batchSize ?? MAX_BATCH_SIZE[api]));
  return api === 'rest' ? batches : batches + 2;
}

/**
 * Yield `first`, then the rest of `iterator`.
 *
 * @param first - The record already read.
 * @param iterator - The source, positioned after `first`.
 * @yields Every record, in order.
 */
async function* prepend<R>(first: R, iterator: AsyncIterator<R> | Iterator<R>): AsyncGenerator<R> {
  yield first;
  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- reading a stream in order
    const next = await iterator.next();
    if (next.done) return;
    yield next.value;
  }
}

/**
 * Write records to an org through the chosen API, yielding each record's outcome as it's known.
 *
 * The options are validated first, then the first record's columns (see
 * {@link validateImportColumns}), all before any request. Records are read lazily, so a large file
 * isn't loaded into memory, except that Bulk API v1 keeps each batch's rows until its results arrive.
 *
 * Values can be CSV text or JavaScript values: numbers, booleans, `Date`, `null`, and parents as nested
 * objects or dotted columns. The chosen API decides how a field is cleared, as when calling it directly:
 *
 * - `rest`: `null` clears the field. `''` is sent too, and Salesforce decides; `#N/A` is ordinary text.
 * - `bulk` and `bulk2`: `null` and `#N/A` clear the field. `''` leaves it alone.
 *
 * `undefined` or a missing key leaves the field alone on every API. A record with a value no API takes,
 * such as `NaN` or an array, fails without being sent.
 *
 * Per-record failures are results, not exceptions. What happens to a whole batch that fails depends
 * on the API: see each one's notes in docs/design/0074-data-export-import.md.
 *
 * @param connection - The org connection.
 * @param source - The path of a CSV file whose header names the fields, or the records themselves, keyed
 * by field API name: an array, a generator, or any other iterable. Relationship columns like
 * `Account.External__c` work on every API.
 * @param options - The object, operation, API, and API settings.
 * @yields One result per record. REST and Bulk API v1 yield in input order; Bulk API 2.0 yields
 * successes, then failures, then unprocessed records, then records that weren't sent.
 * @throws {SfError} From the validators, before any request; `ColumnDelimiterNotSupportedError` when
 * `columnDelimiter` is given without a file path; and `BulkJobIncompleteError` when a Bulk
 * API 2.0 job doesn't finish.
 */
export function importRecords(
  connection: Connection,
  filePath: string,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult>;
export function importRecords<R extends object>(
  connection: Connection,
  records: AsyncIterable<R> | Iterable<R>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult<R>>;
export async function* importRecords(
  connection: Connection,
  source: string | AsyncIterable<object> | Iterable<object>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult<object>> {
  validateImportOptions(options);

  const isFile = typeof source === 'string';
  if (!isFile && options.columnDelimiter) {
    throw new SfError('A column delimiter applies only to a CSV file path.', 'ColumnDelimiterNotSupportedError', [
      'Pass the delimiter to readCsvRecords instead, if that is where the records come from.',
    ]);
  }
  const records = isFile ? readCsvRecords(source, { columnDelimiter: options.columnDelimiter }) : source;
  const iterator = Symbol.asyncIterator in records ? records[Symbol.asyncIterator]() : records[Symbol.iterator]();

  try {
    const first = await iterator.next();
    if (first.done) {
      return;
    }
    validateImportColumns(options, Object.keys(first.value));

    const all = prepend(first.value, iterator);
    switch (options.api) {
      case 'rest':
        yield* restImport(connection, all, options);
        return;
      case 'bulk':
        yield* bulkV1Import(connection, all, options);
        return;
      case 'bulk2':
        yield* bulkV2Import(connection, all, options);
        return;
    }
  } finally {
    // Close a file this function opened, when the import stops before the end of it.
    if (isFile) await iterator.return?.();
  }
}
