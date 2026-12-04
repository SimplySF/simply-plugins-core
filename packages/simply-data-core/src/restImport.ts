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
import type { CsvRecord } from './csvFormat.js';
import type { ImportRecordResult, ImportRecordsOptions } from './importTypes.js';
import { MAX_BATCH_SIZE } from './importTypes.js';
import { batchesOf, errorMessage, valueOf } from './importRecordUtils.js';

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
 * Turn a CSV row into the record sObject Collections expect.
 *
 * Dotted relationship columns become nested objects: `Account.External__c` becomes
 * `{ Account: { External__c: … } }`, the REST form of the reference the Bulk APIs take as a column.
 * Blank cells are left out, as the Bulk APIs ignore them, so a file behaves the same on every API.
 * An `id` column in any case is sent as `Id`, which is the key jsforce reads for updates.
 *
 * @param record - The CSV row.
 * @returns The REST record.
 */
export function toRestRecord(record: CsvRecord): Record<string, unknown> {
  const rest: Record<string, unknown> = {};

  for (const [column, value] of Object.entries(record)) {
    if (value === '') {
      continue;
    }

    const path = column.split('.');
    if (path.length === 1 && column.toLowerCase() === 'id') {
      rest.Id = value;
      continue;
    }

    let target = rest;
    for (const segment of path.slice(0, -1)) {
      const existing = target[segment];
      const next = typeof existing === 'object' && existing !== null ? (existing as Record<string, unknown>) : {};
      target[segment] = next;
      target = next;
    }
    target[path[path.length - 1]] = value;
  }

  return rest;
}

/**
 * Describe a failed record's errors in one line, as Bulk API result files do.
 *
 * @param errors - The API's errors for the record.
 * @returns `CODE: message (Field, Field); CODE: message`.
 */
function formatErrors(errors: RestResult['errors']): string {
  return errors
    .map((error) =>
      error.fields?.length
        ? `${error.errorCode}: ${error.message} (${error.fields.join(', ')})`
        : `${error.errorCode}: ${error.message}`,
    )
    .join('; ');
}

/**
 * Send one batch as one sObject Collections request.
 *
 * @param sobject - The jsforce SObject.
 * @param batch - The records.
 * @param options - The import options.
 * @returns One result per record, in order.
 */
async function sendBatch(
  sobject: RestSObject,
  batch: CsvRecord[],
  options: ImportRecordsOptions,
): Promise<RestResult[]> {
  // Partial success, as the Bulk APIs give: one bad record doesn't fail the others.
  const dml = { allOrNone: false };

  switch (options.operation) {
    case 'insert':
      return sobject.create(batch.map(toRestRecord), dml);
    case 'update':
      return sobject.update(batch.map(toRestRecord), dml);
    case 'upsert':
      return sobject.upsert(batch.map(toRestRecord), options.externalIdField!, dml);
    case 'delete':
      return sobject.destroy(
        batch.map((record) => valueOf(record, 'Id') ?? ''),
        dml,
      );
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
 * request's error, and the import carries on with the next batch.
 *
 * @param connection - The org connection.
 * @param records - The records, already validated.
 * @param options - The import options, already validated.
 * @yields One result per record, in input order.
 */
export async function* restImport(
  connection: Connection,
  records: AsyncIterable<CsvRecord>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult> {
  const sobject = connection.sobject(options.sobject) as unknown as RestSObject;

  for await (const batch of batchesOf(records, options.batchSize ?? MAX_BATCH_SIZE.rest)) {
    let results: RestResult[];
    try {
      // One request at a time is the point: see the design doc.
      results = await sendBatch(sobject, batch, options);
    } catch (error) {
      const message = errorMessage(error);
      for (const record of batch) {
        yield { record, success: false, error: message };
      }
      continue;
    }

    for (const [index, record] of batch.entries()) {
      const result = results[index];
      if (result?.success) {
        yield { record, success: true, id: result.id, created: result.created ?? options.operation === 'insert' };
      } else {
        yield { record, success: false, error: result ? formatErrors(result.errors) : 'No result was returned.' };
      }
    }
  }
}
