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

import { ConfigAggregator, Connection, Lifecycle, OrgConfigProperties } from '@salesforce/core';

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
export async function* iterateRestRecords(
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
