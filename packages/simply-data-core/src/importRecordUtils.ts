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

// Helpers shared by the per-API import implementations. Not exported from the package.

import type { CsvRecord } from './csvFormat.js';
import type { ImportOperation } from './importTypes.js';

/** Default Bulk job wait: 30 minutes, as `sf data import bulk` uses. */
export const DEFAULT_WAIT_TIMEOUT = 30 * 60 * 1000;

/** Default Bulk job poll interval: 5 seconds. */
export const DEFAULT_POLL_INTERVAL = 5000;

/**
 * Group an async iterable into arrays of at most `size` items, pulling lazily.
 *
 * @param source - The items.
 * @param size - The most items per array.
 * @yields Each full array, then any remainder.
 */
export async function* batchesOf<T>(source: AsyncIterable<T>, size: number): AsyncGenerator<T[]> {
  let batch: T[] = [];
  for await (const item of source) {
    batch.push(item);
    if (batch.length === size) {
      yield batch;
      batch = [];
    }
  }
  if (batch.length > 0) {
    yield batch;
  }
}

/**
 * Find a record's value for a field, matching the header case-insensitively, as Salesforce does.
 *
 * @param record - The record.
 * @param field - The field name.
 * @returns The value, or `undefined` when there is no such column.
 */
export function valueOf(record: CsvRecord, field: string): string | undefined {
  const lower = field.toLowerCase();
  const key = Object.keys(record).find((name) => name.toLowerCase() === lower);
  return key === undefined ? undefined : record[key];
}

/**
 * The jsforce name for an operation.
 *
 * @param operation - The operation.
 * @returns The Bulk API operation name.
 */
export function bulkOperation(operation: ImportOperation): 'insert' | 'update' | 'upsert' | 'delete' | 'hardDelete' {
  return operation === 'hard-delete' ? 'hardDelete' : operation;
}

/** Whether an operation identifies records by `Id` alone. */
export function isDelete(operation: ImportOperation): boolean {
  return operation === 'delete' || operation === 'hard-delete';
}

/**
 * The record a Bulk API is sent. Deletes send only `Id`, since that's all the API reads; other
 * operations send the row as it is, and the API ignores blank cells as it does for any CSV upload.
 *
 * @param record - The input row.
 * @param operation - The operation.
 * @returns The row to upload.
 */
export function toBulkRecord(record: CsvRecord, operation: ImportOperation): CsvRecord {
  return isDelete(operation) ? { Id: valueOf(record, 'Id') ?? '' } : record;
}

/**
 * Every column that appears in any of the records, in the order first seen. The Bulk APIs take CSV,
 * whose header has to name them all up front.
 *
 * @param records - The records.
 * @returns The column names.
 */
export function columnsOf(records: readonly CsvRecord[]): string[] {
  return [...new Set(records.flatMap((record) => Object.keys(record)))];
}

/**
 * Describe an error for a result file.
 *
 * @param error - Whatever was thrown.
 * @returns Its message.
 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
