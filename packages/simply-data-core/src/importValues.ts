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

// Turns records with JavaScript values into what each API takes. Not exported from the package.

import { SfError } from '@salesforce/core';
import type { CsvRecord } from './csvFormat.js';

/** A value both kinds of API can be sent, once parents are taken apart. */
type Leaf = string | number | boolean | null;

/** What a Bulk API reads as "clear this field". */
const BULK_NULL = '#N/A';

/** The error code of a record that was never sent, because of a value no API takes. */
export const INVALID_VALUE = 'INVALID_VALUE';

/** A record with a value no API takes. The import fails that record, naming the field. */
export class InvalidValueError extends SfError {
  /**
   * @param field - The field, as a dotted path.
   * @param reason - What is wrong with its value.
   */
  public constructor(
    public readonly field: string,
    reason: string,
  ) {
    super(`${field}: ${reason}`, 'InvalidValueError');
  }
}

/** Whether a value is a parent record, such as `{ External__c: 'A-1' }`. */
function isParent(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === '[object Object]';
}

/**
 * Check one field's value and convert a `Date` to text.
 *
 * @param field - The field's dotted path, for the error.
 * @param value - The value.
 * @returns The value to send.
 * @throws {InvalidValueError} When it isn't text, a finite number, a boolean, a valid `Date`, or `null`.
 */
function toLeaf(field: string, value: unknown): Leaf {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    // JSON turns these into null, which would clear the field.
    if (!Number.isFinite(value)) throw new InvalidValueError(field, `${value} isn't a number Salesforce can store.`);
    return value;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new InvalidValueError(field, 'The date is invalid.');
    return value.toISOString();
  }
  throw new InvalidValueError(
    field,
    `${Array.isArray(value) ? 'An array' : `A value of type ${typeof value}`} can't be written to a field.`,
  );
}

/**
 * List a record's fields by dotted path. `undefined` is left out, and so is the `attributes` object that
 * `connection.query()` puts on records.
 *
 * @param record - The record.
 * @param prefix - The path of the parent being read.
 * @returns Each field's path and value.
 * @throws {InvalidValueError} From {@link toLeaf}.
 */
function fieldsOf(record: object, prefix = ''): Array<[string, Leaf]> {
  return Object.entries(record).flatMap(([key, value]: [string, unknown]): Array<[string, Leaf]> => {
    if (value === undefined || (key === 'attributes' && isParent(value))) {
      return [];
    }
    const path = `${prefix}${key}`;
    return isParent(value) ? fieldsOf(value, `${path}.`) : [[path, toLeaf(path, value)]];
  });
}

/**
 * Turn a record into the form sObject Collections take.
 *
 * Dotted relationship columns become nested objects: `Account.External__c` becomes
 * `{ Account: { External__c: … } }`, the REST form of the reference the Bulk APIs take as a column.
 * `null` and `''` are sent as they are, `undefined` is left out, and a `Date` becomes ISO text. An `id`
 * key in any case is sent as `Id`, which is the key jsforce reads for updates.
 *
 * @param record - The record, with text or JavaScript values.
 * @returns The REST record.
 * @throws {SfError} `InvalidValueError` for `NaN`, infinity, an array, or any other value REST can't take.
 */
export function toRestRecord(record: object): Record<string, unknown> {
  const rest: Record<string, unknown> = {};

  for (const [column, value] of fieldsOf(record)) {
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
 * Turn a record into a row of a Bulk API's CSV: dotted columns for parents, `#N/A` for `null`, and text
 * for everything else.
 *
 * @param record - The record, with text or JavaScript values.
 * @returns The row.
 * @throws {InvalidValueError} For a value a Bulk API can't take.
 */
export function toBulkRow(record: object): CsvRecord {
  return Object.fromEntries(
    fieldsOf(record).map(([column, value]) => [column, value === null ? BULK_NULL : String(value)]),
  );
}
