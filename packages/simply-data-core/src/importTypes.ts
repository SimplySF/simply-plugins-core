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

import type { ColumnDelimiter, CsvRecord } from './csvFormat.js';

/**
 * The APIs `importRecords` can load through: `rest` (sObject Collections), `bulk` (Bulk API v1), and
 * `bulk2` (Bulk API v2). See docs/design/0074-data-export-import.md for when to pick which.
 */
export const IMPORT_APIS = ['rest', 'bulk', 'bulk2'] as const;

/** An API `importRecords` can load through. See {@link IMPORT_APIS}. */
export type ImportApi = (typeof IMPORT_APIS)[number];

/** The write operations `importRecords` supports. `hard-delete` needs a Bulk API. */
export const IMPORT_OPERATIONS = ['insert', 'update', 'upsert', 'delete', 'hard-delete'] as const;

/** A write operation. See {@link IMPORT_OPERATIONS}. */
export type ImportOperation = (typeof IMPORT_OPERATIONS)[number];

/**
 * The largest batch each API accepts, which is also its default batch size. Bulk API v2 has no entry:
 * Salesforce chunks its data itself, so it takes no batch size at all.
 */
export const MAX_BATCH_SIZE = {
  /** sObject Collections take at most 200 records per request. */
  rest: 200,
  /** A Bulk API v1 batch holds at most 10,000 records. */
  bulk: 10_000,
} as const;

export type ImportRecordsOptions = {
  /** API name of the object to write to. */
  sobject: string;
  operation: ImportOperation;
  api: ImportApi;
  /**
   * Records per request (`rest`) or per batch (`bulk`). Defaults to {@link MAX_BATCH_SIZE}. Rejected
   * for `bulk2`.
   *
   * Over REST each request is one transaction, so this is how many records triggers and flows see
   * at once. The Bulk APIs always hand automation chunks of 200, whatever the batch size.
   */
  batchSize?: number;
  /** Run a Bulk API v1 job's batches one at a time. `bulk` only. */
  serial?: boolean;
  /** The delimiter of the CSV file, when importing from a file path. Defaults to `COMMA`. */
  columnDelimiter?: ColumnDelimiter;
  /** The external ID field to match on. Required for `upsert`, rejected otherwise. */
  externalIdField?: string;
  /** How long to wait for a Bulk job, in milliseconds. Defaults to 30 minutes. */
  waitTimeout?: number;
  /** How often to poll a Bulk job, in milliseconds. Defaults to 5 seconds. */
  pollInterval?: number;
  /**
   * `bulk2` only: return the caller's own record in each result, instead of Salesforce's text copy of
   * the row. Off by default, because it keeps every record in memory until the job ends. The other APIs
   * always return the caller's own record.
   */
  matchInput?: boolean;
  /** Called with each Bulk job's ID as soon as the job exists, so a caller can report it early. */
  onJob?: (jobId: string) => void;
};

/** One reason a record failed. */
export type ImportRecordError = {
  /**
   * Salesforce's status code, such as `UNABLE_TO_LOCK_ROW`. `INVALID_VALUE` for a record that wasn't
   * sent because of a value no API takes, `NOT_PROCESSED` when there is no result for the record, and
   * the error's name when a whole request or batch failed.
   */
  code: string;
  message: string;
  /** The fields the error names, if any. */
  fields: string[];
};

/** The outcome for one input record. `R` is the type of the records passed in. */
export type ImportRecordResult<R = CsvRecord> = {
  /**
   * The input record, as given. Over `bulk2` without `matchInput`, Salesforce's text copy of the row
   * instead (only `Id`, for deletes).
   */
  record: R | CsvRecord;
  success: boolean;
  /** The record's ID, when the API returned one. */
  id?: string;
  /** Whether the record was created rather than updated, when the API reports it. */
  created?: boolean;
  /** Why the record failed. Set only when `success` is `false`. */
  error?: string;
  /** The same failure in parts, for testing its code. Set only when `success` is `false`. */
  errors?: ImportRecordError[];
};
