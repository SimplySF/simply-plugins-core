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

import type { Connection } from '@salesforce/core';
import type { ImportRecordError, ImportRecordResult, ImportRecordsOptions } from './importTypes.js';
import { MAX_BATCH_SIZE } from './importTypes.js';
import { batchesOf, errorCode, errorMessage, idOf, isDelete, tryEncode, type Encoded } from './importRecordUtils.js';
import { toRestRecord } from './importValues.js';

/** The per-record result shape jsforce's sObject Collections calls return. */
type RestResult = {
  success: boolean;
  id?: string;
  created?: boolean;
  errors: Array<{ errorCode: string; message: string; fields?: string[] }>;
};

/** The slice of jsforce's `SObject` this module calls, typed loosely enough to take any object. */
type RestSObject = {
  create(records: Array<Record<string, unknown>>, options: { allOrNone: boolean }): Promise<RestResult[]>;
  update(records: Array<Record<string, unknown>>, options: { allOrNone: boolean }): Promise<RestResult[]>;
  upsert(
    records: Array<Record<string, unknown>>,
    extIdField: string,
    options: { allOrNone: boolean },
  ): Promise<RestResult[]>;
  destroy(ids: string[], options: { allOrNone: boolean }): Promise<RestResult[]>;
};

/**
 * Describe a failed record's errors in one line, as Bulk API result files do.
 *
 * @param errors - The API's errors for the record.
 * @returns `CODE: message (Field, Field); CODE: message`.
 */
function formatErrors(errors: ImportRecordError[]): string {
  return errors
    .map((error) =>
      error.fields.length
        ? `${error.code}: ${error.message} (${error.fields.join(', ')})`
        : `${error.code}: ${error.message}`,
    )
    .join('; ');
}

/**
 * Send one batch as one sObject Collections request.
 *
 * @param sobject - The jsforce SObject.
 * @param batch - The encoded records.
 * @param options - The import options.
 * @returns One result per record, in order.
 */
async function sendBatch(
  sobject: RestSObject,
  batch: Array<Record<string, unknown>>,
  options: ImportRecordsOptions,
): Promise<RestResult[]> {
  // Partial success, as the Bulk APIs give: one bad record doesn't fail the others.
  const dml = { allOrNone: false };

  switch (options.operation) {
    case 'insert':
      return sobject.create(batch, dml);
    case 'update':
      return sobject.update(batch, dml);
    case 'upsert':
      return sobject.upsert(batch, options.externalIdField!, dml);
    case 'delete':
      return sobject.destroy(batch.map(idOf), dml);
    case 'hard-delete':
      // validateImportOptions rejects this before any request.
      throw new Error('Hard delete needs a Bulk API.');
  }
}

/**
 * Import records over sObject Collections, `batchSize` records per request, one request at a time.
 *
 * Each request is one transaction, so `batchSize` is how many records triggers and flows see at once.
 * A request that fails outright (rather than per record) marks each of its records failed with the
 * request's error, and the import carries on with the next batch. A record with a value REST can't take
 * fails without being sent.
 *
 * @param connection - The org connection.
 * @param records - The records, already validated.
 * @param options - The import options, already validated.
 * @yields One result per record, in input order.
 */
export async function* restImport<R extends object>(
  connection: Connection,
  records: AsyncIterable<R>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult<R>> {
  const sobject = connection.sobject(options.sobject) as unknown as RestSObject;

  for await (const batch of batchesOf(records, options.batchSize ?? MAX_BATCH_SIZE.rest)) {
    const encoded: Array<Encoded<Record<string, unknown>>> = batch.map((record) =>
      tryEncode(() => (isDelete(options.operation) ? { Id: idOf(record) } : toRestRecord(record))),
    );
    const sent = encoded.flatMap((item) => ('sent' in item ? [item.sent] : []));

    let results: RestResult[] = [];
    let failure: ImportRecordError | undefined;
    if (sent.length > 0) {
      try {
        // One request at a time is the point: see the design doc.
        results = await sendBatch(sobject, sent, options);
      } catch (error) {
        failure = { code: errorCode(error), message: errorMessage(error), fields: [] };
      }
    }

    // Results are in the order of the records sent, which leaves out the ones that couldn't be.
    let position = 0;
    for (const [index, record] of batch.entries()) {
      const item = encoded[index];
      if ('errors' in item) {
        yield { record, success: false, error: formatErrors(item.errors), errors: item.errors };
        continue;
      }
      if (failure) {
        yield { record, success: false, error: failure.message, errors: [failure] };
        continue;
      }

      const result = results[position++];
      if (result?.success) {
        yield { record, success: true, id: result.id, created: result.created ?? options.operation === 'insert' };
      } else if (result) {
        const errors = result.errors.map((error) => ({
          code: error.errorCode,
          message: error.message,
          fields: error.fields ?? [],
        }));
        yield { record, success: false, error: formatErrors(errors), errors };
      } else {
        const message = 'No result was returned.';
        yield { record, success: false, error: message, errors: [{ code: 'NOT_PROCESSED', message, fields: [] }] };
      }
    }
  }
}
