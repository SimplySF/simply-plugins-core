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
import type { ImportRecordError, ImportRecordResult, ImportRecordsOptions } from './importTypes.js';
import { MAX_BATCH_SIZE } from './importTypes.js';
import {
  batchesOf,
  bulkOperation,
  columnsOf,
  DEFAULT_POLL_INTERVAL,
  DEFAULT_WAIT_TIMEOUT,
  errorCode,
  errorMessage,
  parseBulkError,
  toBulkRecord,
  tryEncode,
  type Encoded,
} from './importRecordUtils.js';

/** One row of a Bulk API v1 batch result, in the same position as its input row. */
type BatchResultRow = { id: string | null; success: boolean; created: boolean; errors: string[] };

/** The slice of a jsforce Bulk API v1 batch this module uses. */
type V1Batch = {
  id?: string;
  on(event: 'queue', listener: () => void): void;
  poll(interval: number, timeout: number): void;
  execute(records: CsvRecord[]): PromiseLike<unknown>;
};

/** The slice of a jsforce Bulk API v1 job this module uses. */
type V1Job = {
  id: string | null;
  on(event: 'open', listener: () => void): void;
  createBatch(): V1Batch;
  close(): Promise<unknown>;
};

/** A submitted batch: its input records, what each was sent as, and its outcome once it settles. */
type SubmittedBatch<R> = {
  records: R[];
  encoded: Array<Encoded<CsvRecord>>;
  outcome: Promise<{ rows: BatchResultRow[] } | { error: unknown; batchId?: string }>;
};

/**
 * Explain a batch that produced no per-record results.
 *
 * @param error - What the batch failed with.
 * @param jobId - The job, for the timeout message.
 * @param batchId - The batch, for the timeout message.
 * @returns The message for every record in the batch.
 */
function batchFailureMessage(error: unknown, jobId: string | null, batchId: string | undefined): string {
  if (error instanceof Error && error.name === 'PollingTimeout') {
    return `Not processed within the wait time. Bulk API job ${jobId ?? '?'}, batch ${batchId ?? '?'} may still finish in the org.`;
  }
  return `Batch failed: ${errorMessage(error)}`;
}

/**
 * Import records through one Bulk API v1 job, `batchSize` records per batch.
 *
 * Batches are submitted as they fill, so the org can start on the first while the file is still
 * being read; with `serial`, the org processes them one at a time. Results come back in batch order.
 * Each batch's input rows are kept until its results arrive, since Bulk API v1 returns results by
 * position rather than with the input columns.
 *
 * A record with a value the API can't take fails without being sent. A batch that fails or times out marks each of its records failed. The job is closed either way.
 *
 * @param connection - The org connection.
 * @param records - The records, already validated.
 * @param options - The import options, already validated.
 * @yields One result per record, in input order.
 */
export async function* bulkV1Import<R extends object>(
  connection: Connection,
  records: AsyncIterable<R>,
  options: ImportRecordsOptions,
): AsyncGenerator<ImportRecordResult<R>> {
  const job = connection.bulk.createJob(options.sobject, bulkOperation(options.operation), {
    extIdField: options.externalIdField,
    concurrencyMode: options.serial ? 'Serial' : 'Parallel',
  }) as unknown as V1Job;
  job.on('open', () => {
    if (job.id) options.onJob?.(job.id);
  });

  const deadline = Date.now() + (options.waitTimeout ?? DEFAULT_WAIT_TIMEOUT);
  const interval = options.pollInterval ?? DEFAULT_POLL_INTERVAL;
  const submitted: Array<SubmittedBatch<R>> = [];
  let jobUsed = false;

  try {
    for await (const batchRecords of batchesOf(records, options.batchSize ?? MAX_BATCH_SIZE.bulk)) {
      const encoded = batchRecords.map((record) => tryEncode(() => toBulkRecord(record, options.operation)));
      const rows = encoded.flatMap((item) => ('sent' in item ? [item.sent] : []));
      if (rows.length === 0) {
        submitted.push({ records: batchRecords, encoded, outcome: Promise.resolve({ rows: [] }) });
        continue;
      }

      jobUsed = true;
      const batch = job.createBatch();
      // Every batch shares one deadline, so `waitTimeout` bounds the whole job, not each batch.
      batch.on('queue', () => batch.poll(interval, Math.max(1, deadline - Date.now())));

      // jsforce takes the CSV header from the first row, so give every row the batch's full set of
      // columns. A blank cell is ignored, the same as a missing one.
      const columns = columnsOf(rows);
      const outcome = Promise.resolve(
        batch.execute(rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? ''])))),
      ).then(
        (results) => ({ rows: results as BatchResultRow[] }),
        (error: unknown) => ({ error, batchId: batch.id }),
      );
      submitted.push({ records: batchRecords, encoded, outcome });
    }

    for (const { records: batchRecords, encoded, outcome } of submitted) {
      // eslint-disable-next-line no-await-in-loop -- results are yielded in batch order
      const settled = await outcome;

      const failure: ImportRecordError | undefined =
        'error' in settled
          ? {
              code: errorCode(settled.error),
              message: batchFailureMessage(settled.error, job.id, settled.batchId),
              fields: [],
            }
          : undefined;

      // Results are in the order of the rows sent, which leaves out the records that couldn't be.
      let position = 0;
      for (const [index, record] of batchRecords.entries()) {
        const item = encoded[index];
        if ('errors' in item) {
          yield { record, success: false, error: item.errors[0].message, errors: item.errors };
          continue;
        }
        if (failure || 'error' in settled) {
          yield { record, success: false, error: failure?.message, errors: failure && [failure] };
          continue;
        }

        const row = settled.rows[position++];
        if (row?.success) {
          yield { record, success: true, id: row.id ?? undefined, created: row.created };
        } else if (row) {
          yield { record, success: false, error: row.errors.join('; '), errors: row.errors.map(parseBulkError) };
        } else {
          const message = 'No result was returned.';
          yield { record, success: false, error: message, errors: [{ code: 'NOT_PROCESSED', message, fields: [] }] };
        }
      }
    }
  } finally {
    // Closing a job only stops it taking new batches; batches already queued still run.
    if (jobUsed) await job.close().catch(() => undefined);
  }
}
