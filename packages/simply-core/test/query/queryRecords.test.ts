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

import { QueryJobV2 } from '@jsforce/jsforce-node/lib/api/bulk2.js';
import type { Schema } from '@jsforce/jsforce-node';
import { ConfigAggregator, Connection, Lifecycle } from '@salesforce/core';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import sinon from 'sinon';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Response } from 'undici';
import { queryRecords } from '../../src/query/queryRecords.js';

vi.mock('undici', async () => {
  const actual = await vi.importActual<typeof import('undici')>('undici');
  return { ...actual, fetch: vi.fn() };
});

const { fetch: mockFetch } = await import('undici');

async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of gen) {
    items.push(item);
  }
  return items;
}

describe('queryRecords', () => {
  const $$ = new TestContext({ sinon });
  const testOrg = new MockTestOrgData();

  beforeAll(async () => {
    await $$.stubAuths(testOrg);
  });

  afterEach(() => {
    $$.restore();
    vi.mocked(mockFetch).mockReset();
  });

  /** Stub the COUNT() query's total, and the pages the query itself returns. */
  function stubRest(countTotal: number, ...pages: Array<Array<Record<string, unknown>>>) {
    const pageCount = Math.max(pages.length, 1);
    const page = (index: number) => ({
      totalSize: pages.flat().length,
      done: index === pageCount - 1,
      records: pages[index] ?? [],
      ...(index < pageCount - 1 ? { nextRecordsUrl: `/query/01g-${index + 1}` } : {}),
    });
    const isCount = (soql: string) => soql.startsWith('SELECT COUNT() ');
    const query = $$.SANDBOX.stub(Connection.prototype, 'query').callsFake(((soql: string) =>
      Promise.resolve(isCount(soql) ? { totalSize: countTotal, done: true, records: [] } : page(0))) as never);
    const queryMore = $$.SANDBOX.stub(Connection.prototype, 'queryMore').callsFake(((url: string) =>
      Promise.resolve(page(Number(url.split('-').pop())))) as never);
    const queries = () => query.args.map(([soql]) => soql);
    return { queryMore, counts: () => queries().filter(isCount), reads: () => queries().filter((q) => !isCount(q)) };
  }

  it('uses the REST API and flattens relationship fields when the count is at or under the threshold', async () => {
    const connection = await testOrg.getConnection();

    const { counts, reads } = stubRest(2000, [
      {
        attributes: { type: 'Contact', url: '/services/data/v62.0/sobjects/Contact/003xx' },
        Id: '003xx0000000001',
        Name: 'Jane Doe',
        Account: { Name: 'Acme' },
      },
    ]);

    const records = await collect(queryRecords(connection, 'SELECT Id, Name, Account.Name FROM Contact ORDER BY Name'));

    expect(records).to.deep.equal([{ Id: '003xx0000000001', Name: 'Jane Doe', 'Account.Name': 'Acme' }]);
    expect(counts()).to.deep.equal(['SELECT COUNT() FROM Contact']);
    expect(reads()).to.have.length(1);
  });

  it('uses Bulk API v2 when the count exceeds the threshold', async () => {
    const connection = await testOrg.getConnection();

    $$.SANDBOX.stub(Connection.prototype, 'query').resolves({ totalSize: 2001, done: true, records: [] });
    $$.SANDBOX.stub(Connection.prototype, 'refreshAuth').resolves();
    $$.SANDBOX.stub(QueryJobV2.prototype, 'open').resolves({ id: '750xx', numberRecordsProcessed: 2001 } as never);
    $$.SANDBOX.stub(QueryJobV2.prototype, 'poll').callsFake(async function (this: QueryJobV2<Schema>) {
      this.emit('jobComplete', { id: '750xx', numberRecordsProcessed: 2001 });
    });

    vi.mocked(mockFetch).mockResolvedValueOnce(
      new Response('Id,Name\n001,Foo\n002,Bar\n', { status: 200, headers: { 'sforce-locator': 'null' } }),
    );

    const records = await collect(queryRecords(connection, 'SELECT Id, Name FROM Contact'));

    expect(records).to.deep.equal([
      { Id: '001', Name: 'Foo' },
      { Id: '002', Name: 'Bar' },
    ]);
  });

  it('respects a custom bulkThreshold', async () => {
    const connection = await testOrg.getConnection();

    $$.SANDBOX.stub(Connection.prototype, 'query').resolves({ totalSize: 5, done: true, records: [] });
    $$.SANDBOX.stub(Connection.prototype, 'refreshAuth').resolves();
    $$.SANDBOX.stub(QueryJobV2.prototype, 'open').resolves({ id: '750xx', numberRecordsProcessed: 5 } as never);
    $$.SANDBOX.stub(QueryJobV2.prototype, 'poll').callsFake(async function (this: QueryJobV2<Schema>) {
      this.emit('jobComplete', { id: '750xx', numberRecordsProcessed: 5 });
    });

    vi.mocked(mockFetch).mockResolvedValueOnce(
      new Response('Id\n001\n', { status: 200, headers: { 'sforce-locator': 'null' } }),
    );

    const records = await collect(queryRecords(connection, 'SELECT Id FROM Contact', { bulkThreshold: 1 }));

    expect(records).to.deep.equal([{ Id: '001' }]);
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('strips ORDER BY and LIMIT when deriving the COUNT() query', async () => {
    const connection = await testOrg.getConnection();

    const { counts } = stubRest(0);

    await collect(queryRecords(connection, "SELECT Id FROM Contact WHERE Name = 'Foo' ORDER BY Name ASC LIMIT 10"));

    expect(counts()).to.deep.equal(["SELECT COUNT() FROM Contact WHERE Name = 'Foo'"]);
  });

  it('returns every record past the 10,000-record cap', async () => {
    const connection = await testOrg.getConnection();
    const pages = Array.from({ length: 6 }, (_, page) =>
      Array.from({ length: 2000 }, (__, index) => ({ Id: String(page * 2000 + index) })),
    );
    stubRest(12_000, ...pages);

    const records = await collect(queryRecords(connection, 'SELECT Id FROM Contact', { bulkThreshold: 20_000 }));

    expect(records).to.have.length(12_000);
    expect(records[11_999]).to.deep.equal({ Id: '11999' });
  });

  it('fetches a REST page only when the caller reaches it', async () => {
    const connection = await testOrg.getConnection();
    const { queryMore } = stubRest(3, [{ Id: '1' }, { Id: '2' }], [{ Id: '3' }]);

    const records = queryRecords(connection, 'SELECT Id FROM Contact');
    await records.next();
    await records.next();
    expect(queryMore.callCount).to.equal(0);

    expect((await records.next()).value).to.deep.equal({ Id: '3' });
    expect(queryMore.callCount).to.equal(1);
  });

  it('stops at the org-max-query-limit the user set, with a warning', async () => {
    const connection = await testOrg.getConnection();
    stubRest(3, [{ Id: '1' }, { Id: '2' }], [{ Id: '3' }]);
    $$.SANDBOX.stub(ConfigAggregator.prototype, 'getInfo').returns({ value: 2 } as never);
    const warn = $$.SANDBOX.stub(Lifecycle.prototype, 'emitWarning').resolves();

    const records = await collect(queryRecords(connection, 'SELECT Id FROM Contact'));

    expect(records).to.deep.equal([{ Id: '1' }, { Id: '2' }]);
    expect(warn.firstCall.args[0]).to.contain('missing 1 records');
  });

  it.each([
    [
      "SELECT Id FROM Case WHERE Subject = 'please order by phone' AND IsClosed = false ORDER BY Id",
      "SELECT COUNT() FROM Case WHERE Subject = 'please order by phone' AND IsClosed = false",
    ],
    [
      "SELECT Id FROM Case WHERE Subject = 'it\\'s from order by' LIMIT 5",
      "SELECT COUNT() FROM Case WHERE Subject = 'it\\'s from order by'",
    ],
    [
      'SELECT Id FROM Account WHERE Id IN (SELECT AccountId FROM Contact ORDER BY Name LIMIT 5) AND Name != null',
      'SELECT COUNT() FROM Account WHERE Id IN (SELECT AccountId FROM Contact ORDER BY Name LIMIT 5) AND Name != null',
    ],
  ])('counts only the outer query: %s', async (soql, expected) => {
    const connection = await testOrg.getConnection();
    const { counts } = stubRest(1);

    await collect(queryRecords(connection, soql));

    expect(counts()).to.deep.equal([expected]);
  });

  it('uses REST for a small LIMIT on a large object', async () => {
    const connection = await testOrg.getConnection();
    const { reads } = stubRest(1_000_000);

    await collect(queryRecords(connection, 'SELECT Id FROM Contact LIMIT 10'));

    expect(reads()).to.have.length(1);
  });

  it.each([
    'SELECT Id, (SELECT Id FROM Contacts) FROM Account',
    'SELECT Name, COUNT(Id) FROM Account GROUP BY Name',
    'SELECT MAX(CreatedDate) FROM Account',
    'SELECT Id FROM Account LIMIT 10 OFFSET 5000',
    'SELECT TYPEOF What WHEN Account THEN Name END FROM Event',
  ])('goes straight to REST for a query Bulk API v2 rejects: %s', async (soql) => {
    const connection = await testOrg.getConnection();
    const { counts, reads } = stubRest(1_000_000);

    await collect(queryRecords(connection, soql));

    expect(counts()).to.deep.equal([]);
    expect(reads()).to.have.length(1);
  });

  it('rejects a query with no FROM clause', async () => {
    const connection = await testOrg.getConnection();
    await expect(collect(queryRecords(connection, 'SELECT Id'))).rejects.toMatchObject({ name: 'InvalidQueryError' });
  });

  it('keeps the selected field names when a parent is missing', async () => {
    const connection = await testOrg.getConnection();
    stubRest(2, [
      { Id: '1', Fax: null, Account: null },
      { Id: '2', Fax: '5', Account: { Name: 'Acme', Owner: null } },
    ]);

    const records = await collect(
      queryRecords(connection, 'SELECT Id, Fax, account.Name, Account.Owner.Name FROM Contact'),
    );

    expect(records).to.deep.equal([
      { Id: '1', Fax: '', 'Account.Name': '', 'Account.Owner.Name': '' },
      { Id: '2', Fax: '5', 'Account.Name': 'Acme', 'Account.Owner.Name': '' },
    ]);
  });

  it('rejects, rather than hanging, when a Bulk result page fails', async () => {
    const connection = await testOrg.getConnection();
    $$.SANDBOX.stub(Connection.prototype, 'query').resolves({ totalSize: 5000, done: true, records: [] });
    $$.SANDBOX.stub(Connection.prototype, 'refreshAuth').resolves();
    $$.SANDBOX.stub(QueryJobV2.prototype, 'open').resolves({ id: '750xx' } as never);
    $$.SANDBOX.stub(QueryJobV2.prototype, 'poll').callsFake(async function (this: QueryJobV2<Schema>) {
      this.emit('jobComplete', { id: '750xx', numberRecordsProcessed: 5000 });
    });
    vi.mocked(mockFetch)
      .mockResolvedValueOnce(new Response('Id\n001\n', { status: 200, headers: { 'sforce-locator': 'next' } }))
      .mockResolvedValueOnce(new Response('', { status: 500 }));

    await expect(collect(queryRecords(connection, 'SELECT Id FROM Contact'))).rejects.toMatchObject({
      name: 'BulkQueryResultFetchError',
    });
  });
});
