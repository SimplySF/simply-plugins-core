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

import { pipeline } from 'node:stream';
import { parse } from 'csv-parse';
import { ConfigAggregator, Connection, Lifecycle, OrgConfigProperties, SfError } from '@salesforce/core';
import { streamBulkQuery } from '../bulk/streamBulkQuery.js';
import { readSoqlClauses } from './soqlClauses.js';

export type QueryRecordsOptions = {
  /** Query all records, including archived/deleted ones. Defaults to `false`. */
  scanAll?: boolean;
  /**
   * Row-count threshold at or under which the REST API is used instead of Bulk API v2.
   * Defaults to 2000.
   */
  bulkThreshold?: number;
  /** How often to poll a Bulk API v2 query job for completion, in milliseconds. Defaults to 5 seconds. */
  pollInterval?: number;
  /** How long to wait for a Bulk API v2 query job to complete, in milliseconds. Defaults to 30 minutes. */
  pollTimeout?: number;
};

const DEFAULT_BULK_THRESHOLD = 2000;

/**
 * Flatten a REST query result record into the same shape Bulk API v2's CSV results use: parent
 * relationship fields (e.g. `Contact.Account.Name`) as dot-joined flat keys instead of nested
 * objects, every value stringified, and the `attributes` metadata property dropped.
 *
 * REST returns a missing parent as `Owner: null`, without saying which of its fields were selected, so
 * those come from the query: each becomes an empty value, as it is in Bulk's CSV.
 *
 * @param record - The REST query result record to flatten.
 * @param parentFields - The parent fields the query selects, such as `Owner.Name`.
 * @param prefix - The dot-joined key prefix to prepend; used internally for recursive calls into
 * nested relationship objects. Callers should omit this.
 * @returns A flat record with dot-joined keys and stringified values.
 */
function flattenRestRecord(
  record: Record<string, unknown>,
  parentFields: readonly string[],
  prefix = '',
): Record<string, string> {
  const flat: Record<string, string> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key === 'attributes') {
      continue;
    }

    const flatKey = prefix ? `${prefix}.${key}` : key;

    if (value === null || value === undefined) {
      const parentPrefix = `${flatKey}.`.toLowerCase();
      const missing = parentFields.filter((field) => field.toLowerCase().startsWith(parentPrefix));
      if (missing.length === 0) {
        flat[flatKey] = '';
      }
      for (const field of missing) {
        // Keep the API's spelling of the parent, so the key matches the records that have one.
        flat[`${flatKey}${field.slice(flatKey.length)}`] = '';
      }
    } else if (typeof value === 'object' && !Array.isArray(value)) {
      Object.assign(flat, flattenRestRecord(value as Record<string, unknown>, parentFields, flatKey));
    } else if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      typeof value === 'bigint' ||
      Array.isArray(value)
    ) {
      flat[flatKey] = String(value);
    } else {
      flat[flatKey] = '';
    }
  }

  return flat;
}

/**
 * Run a query over REST, fetching each page only once the records of the one before it have been read,
 * so at most one page is held in memory. `Connection#autoFetchQuery` collects every page first, and
 * stops at 10,000 records.
 *
 * Like `autoFetchQuery`, this stops at the user's `org-max-query-limit`, with a warning, if they set one.
 *
 * @param conn - The org connection to run the query on.
 * @param soql - The SOQL query to run.
 * @param scanAll - Include deleted and archived records.
 * @yields The records, in REST's own shape.
 */
async function* iterateRestRecords(
  conn: Connection,
  soql: string,
  scanAll: boolean | undefined,
): AsyncGenerator<Record<string, unknown>> {
  const config = await ConfigAggregator.create();
  const configuredLimit = config.getInfo(OrgConfigProperties.ORG_MAX_QUERY_LIMIT).value;
  const limit = configuredLimit ? Number(configuredLimit) : Infinity;

  let page = await conn.query(soql, { scanAll });
  const { totalSize } = page;
  let count = 0;

  for (;;) {
    for (const record of page.records) {
      if (count === limit) {
        // eslint-disable-next-line no-await-in-loop -- the loop ends here
        await Lifecycle.getInstance().emitWarning(
          `The query result is missing ${totalSize - count} records due to the org-max-query-limit setting of ${limit}.`,
        );
        return;
      }
      count++;
      yield record;
    }

    if (!page.nextRecordsUrl) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop -- each page names the next
    page = await conn.queryMore(page.nextRecordsUrl);
  }
}

/**
 * Run a SOQL query, automatically choosing the REST API or Bulk API v2 based on how many rows
 * it actually returns, and yield the results as a stream of flat, string-valued records
 * regardless of which one was used.
 *
 * Small queries pay real, fixed latency for a Bulk API v2 job (creation + polling), so this
 * first runs a cheap `SELECT COUNT()` version of the query. At or under `bulkThreshold`
 * (default 2000, matching the REST API's page size) it fetches the results over REST; above that it
 * uses {@link streamBulkQuery}. Both are streamed, REST one page at a time, so memory usage stays flat
 * regardless of result set size.
 *
 * REST results are flattened to match Bulk's CSV shape (see {@link flattenRestRecord}) and every
 * field is stringified either way, so callers get one consistent record shape no matter which
 * path was taken. Not suitable for Tooling API queries — Bulk API v2 doesn't support them.
 *
 * Queries Bulk API v2 can't run (aggregates, `GROUP BY`, `OFFSET`, `TYPEOF`, child subqueries) skip
 * the count and always use REST. If the user has set the Salesforce CLI's `org-max-query-limit`, REST
 * results stop there.
 *
 * @param conn - The org connection to run the query on.
 * @param soql - The SOQL query to run.
 * @param options - Optional thresholding/polling behavior overrides.
 * @yields Flat, string-valued records, in query result order.
 * @throws {SfError} `InvalidQueryError` if the query has no `FROM` clause.
 */
export async function* queryRecords(
  conn: Connection,
  soql: string,
  options: QueryRecordsOptions = {},
): AsyncGenerator<Record<string, string>> {
  const threshold = options.bulkThreshold ?? DEFAULT_BULK_THRESHOLD;

  const clauses = readSoqlClauses(soql);
  if (!clauses) {
    throw new SfError(`Unable to derive a COUNT() query from: ${soql}`, 'InvalidQueryError');
  }

  let useRest = clauses.restOnly;
  if (!useRest) {
    // COUNT() doesn't accept a field list, ORDER BY, LIMIT, or OFFSET, so only the source is kept.
    const { totalSize } = await conn.query(`SELECT COUNT() ${clauses.source}`, { scanAll: options.scanAll });
    useRest = Math.min(totalSize, clauses.limit ?? Infinity) <= threshold;
  }

  if (useRest) {
    for await (const record of iterateRestRecords(conn, soql, options.scanAll)) {
      yield flattenRestRecord(record, clauses.parentFields);
    }

    return;
  }

  const { stream } = await streamBulkQuery(conn, soql, options);

  // pipeline(), not pipe(), so a failed result page reaches the caller's loop as an error.
  const records = pipeline(stream, parse({ columns: true }), () => undefined) as AsyncIterable<Record<string, string>>;
  for await (const record of records) {
    yield record;
  }
}
