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

/* eslint-disable camelcase -- custom field API names */

import { QueryJobV2 } from '@jsforce/jsforce-node/lib/api/bulk2.js';
import type { Schema } from '@jsforce/jsforce-node';
import { Connection } from '@salesforce/core';
import { MockTestOrgData, TestContext } from '@salesforce/core/testSetup';
import sinon from 'sinon';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Response } from 'undici';
import { queryTyped, type QueryTypedOptions } from '../../src/query/queryTyped.js';

vi.mock('undici', async () => {
  const actual = await vi.importActual<typeof import('undici')>('undici');
  return { ...actual, fetch: vi.fn() };
});

const { fetch: mockFetch } = await import('undici');

const field = (name: string, type: string, relationshipName?: string, referenceTo: string[] = []) => ({
  name,
  type,
  relationshipName: relationshipName ?? null,
  referenceTo,
});

const OBJECTS: Record<string, Array<ReturnType<typeof field>>> = {
  account: [
    field('Id', 'id'),
    field('Name', 'string'),
    field('Active__c', 'boolean'),
    field('AnnualRevenue', 'currency'),
    field('NumberOfEmployees', 'int'),
    field('Founded__c', 'date'),
    field('CreatedDate', 'datetime'),
    field('Opens__c', 'time'),
    field('Regions__c', 'multipicklist'),
    field('BillingAddress', 'address'),
    field('OwnerId', 'reference', 'Owner', ['Group', 'User']),
    field('ParentId', 'reference', 'Parent', ['Account']),
  ],
  name: [field('Id', 'id'), field('Name', 'string'), field('LastLoginDate', 'datetime')],
};

describe('queryTyped', () => {
  const $$ = new TestContext({ sinon });
  const testOrg = new MockTestOrgData();

  beforeAll(async () => {
    await $$.stubAuths(testOrg);
  });

  afterEach(() => {
    $$.restore();
    vi.mocked(mockFetch).mockReset();
  });

  /** Stub an org that returns the same rows as REST records or a Bulk CSV, and record what it was asked. */
  async function stubOrg({ count = 1, rest = [], csv = '' }: { count?: number; rest?: unknown[]; csv?: string }) {
    const connection = await testOrg.getConnection();
    const isCount = (soql: string) => soql.startsWith('SELECT COUNT() ');
    const query = $$.SANDBOX.stub(Connection.prototype, 'query').callsFake(((soql: string) =>
      Promise.resolve(
        isCount(soql)
          ? { totalSize: count, done: true, records: [] }
          : { totalSize: rest.length, done: true, records: rest },
      )) as never);
    const describeStub = $$.SANDBOX.stub(connection, 'describe').callsFake(((name: string) =>
      Promise.resolve({ fields: OBJECTS[name.toLowerCase()] ?? [] })) as never);
    $$.SANDBOX.stub(Connection.prototype, 'refreshAuth').resolves();
    const open = $$.SANDBOX.stub(QueryJobV2.prototype, 'open').resolves({ id: '750xx' } as never);
    $$.SANDBOX.stub(QueryJobV2.prototype, 'poll').callsFake(async function (this: QueryJobV2<Schema>) {
      this.emit('jobComplete', { id: '750xx', numberRecordsProcessed: 1 });
    });
    vi.mocked(mockFetch).mockImplementation(() =>
      Promise.resolve(new Response(csv, { status: 200, headers: { 'sforce-locator': 'null' } })),
    );

    return {
      connection,
      counts: () => query.args.filter(([soql]) => isCount(soql)).length,
      restReads: () => query.args.filter(([soql]) => !isCount(soql)).length,
      bulkJobs: () => open.callCount,
      described: () => describeStub.args.map(([name]) => name),
      run: async (soql: string, options?: QueryTypedOptions) => {
        const records: Array<Record<string, unknown>> = [];
        for await (const record of queryTyped(connection, soql, options)) records.push(record);
        return records;
      },
    };
  }

  const SOQL =
    'SELECT Id, Name, Active__c, AnnualRevenue, NumberOfEmployees, Founded__c, CreatedDate, Opens__c, Regions__c, ' +
    'Owner.Name, Owner.LastLoginDate, Parent.Owner.Name FROM Account';
  const REST = [
    {
      attributes: { type: 'Account', url: '/a' },
      Id: '001',
      Name: '01234',
      Active__c: false,
      AnnualRevenue: 12_345_678,
      NumberOfEmployees: 100,
      Founded__c: '2024-01-31',
      CreatedDate: '2024-01-31T09:30:00.000+0000',
      Opens__c: '09:30:00.000Z',
      Regions__c: 'EMEA;APAC',
      Owner: { attributes: { type: 'Name' }, Name: 'Jane', LastLoginDate: '2024-02-01T00:00:00.000+0000' },
      Parent: { attributes: { type: 'Account' }, Owner: { attributes: { type: 'Name' }, Name: 'Sam' } },
    },
    {
      attributes: { type: 'Account', url: '/b' },
      Id: '002',
      Name: 'true',
      Active__c: true,
      AnnualRevenue: null,
      NumberOfEmployees: 0,
      Founded__c: null,
      CreatedDate: '2024-01-31T09:30:00.000+0000',
      Opens__c: null,
      Regions__c: null,
      Owner: { attributes: { type: 'Name' }, Name: null, LastLoginDate: null },
      Parent: null,
    },
  ];
  const CSV = [
    'Id,Name,Active__c,AnnualRevenue,NumberOfEmployees,Founded__c,CreatedDate,Opens__c,Regions__c,Owner.Name,Owner.LastLoginDate,Parent.Owner.Name',
    '001,01234,false,1.2345678E7,100.0,2024-01-31,2024-01-31T09:30:00.000Z,09:30:00.000Z,EMEA;APAC,Jane,2024-02-01T00:00:00.000Z,Sam',
    '002,true,true,,0,,2024-01-31T09:30:00.000Z,,,,,',
    '',
  ].join('\n');
  const TYPED = [
    {
      Id: '001',
      Name: '01234',
      Active__c: false,
      AnnualRevenue: 12_345_678,
      NumberOfEmployees: 100,
      Founded__c: '2024-01-31',
      CreatedDate: '2024-01-31T09:30:00.000Z',
      Opens__c: '09:30:00.000Z',
      Regions__c: 'EMEA;APAC',
      Owner: { Name: 'Jane', LastLoginDate: '2024-02-01T00:00:00.000Z' },
      Parent: { Owner: { Name: 'Sam' } },
    },
    {
      Id: '002',
      Name: 'true',
      Active__c: true,
      AnnualRevenue: null,
      NumberOfEmployees: 0,
      Founded__c: null,
      CreatedDate: '2024-01-31T09:30:00.000Z',
      Opens__c: null,
      Regions__c: null,
      Owner: null,
      Parent: null,
    },
  ];

  it.each(['rest', 'bulk2'] as const)('yields the same typed records over %s', async (api) => {
    const org = await stubOrg({ rest: REST, csv: CSV });

    expect(await org.run(SOQL, { api })).toStrictEqual(TYPED);
    expect(org.counts()).toBe(0);
    expect(org.bulkJobs()).toBe(api === 'bulk2' ? 1 : 0);
  });

  it('describes each object once per connection', async () => {
    const org = await stubOrg({ csv: CSV });

    await org.run(SOQL, { api: 'bulk2' });
    await org.run(SOQL, { api: 'bulk2' });

    expect(org.described()).toStrictEqual(['Account', 'Name']);
  });

  it('tries a failed describe again on the next query', async () => {
    const org = await stubOrg({ csv: 'Id\n001\n' });
    vi.spyOn(org.connection, 'describe').mockRejectedValueOnce(new Error('timed out'));

    await expect(org.run('SELECT Id FROM Account', { api: 'bulk2' })).rejects.toThrow('timed out');
    expect(await org.run('SELECT Id FROM Account', { api: 'bulk2' })).toStrictEqual([{ Id: '001' }]);
  });

  it('leaves text that looks like a datetime alone', async () => {
    const text = '2024-01-31T09:30:00.000+0000';
    const org = await stubOrg({ rest: [{ attributes: { type: 'Account' }, Name: text }], csv: `Name\n${text}\n` });

    expect(await org.run('SELECT Name FROM Account', { api: 'rest' })).toStrictEqual([{ Name: text }]);
    expect(await org.run('SELECT Name FROM Account', { api: 'bulk2' })).toStrictEqual([{ Name: text }]);
  });

  it('describes nothing over REST when no value looks like a datetime', async () => {
    const org = await stubOrg({ rest: [{ attributes: { type: 'Account' }, Id: '001' }] });

    await org.run('SELECT Id FROM Account', { api: 'rest' });

    expect(org.described()).toStrictEqual([]);
  });

  it.each([
    [2000, 0],
    [2001, 1],
  ])('with auto and %i rows, creates %i Bulk jobs', async (count, jobs) => {
    const org = await stubOrg({ count, csv: 'Id\n001\n' });

    await org.run('SELECT Id FROM Account');

    expect(org.bulkJobs()).toBe(jobs);
    expect(org.restReads()).toBe(1 - jobs);
  });

  it.each([
    'SELECT COUNT(Id) total FROM Account',
    'SELECT Name FROM Account GROUP BY Name',
    'SELECT Id, (SELECT Id FROM Contacts) FROM Account',
  ])('uses REST for %s, and rejects it for bulk2 before any request', async (soql) => {
    const org = await stubOrg({ count: 5000 });

    await org.run(soql);
    expect(org.restReads()).toBe(1);
    expect(org.counts()).toBe(0);

    await expect(org.run(soql, { api: 'bulk2' })).rejects.toMatchObject({ name: 'BulkQueryNotSupportedError' });
    expect(org.restReads()).toBe(1);
    expect(org.bulkJobs()).toBe(0);
  });

  it.each([
    'SELECT Id, BillingAddress FROM Account',
    "SELECT DISTANCE(Location__c, GEOLOCATION(1,2), 'km') d FROM Account",
  ])('uses REST for a field Bulk API 2.0 has no typed value for: %s', async (soql) => {
    const org = await stubOrg({ count: 5000 });

    await org.run(soql);
    expect(org.restReads()).toBe(1);
    await expect(org.run(soql, { api: 'bulk2' })).rejects.toMatchObject({ name: 'BulkQueryNotSupportedError' });
    expect(org.bulkJobs()).toBe(0);
  });

  it('reads aliases, field functions, and any case over Bulk API 2.0', async () => {
    const org = await stubOrg({ csv: 'name,revenue,shown,AnnualRevenue\nAcme,10.0,"USD 1,000",1000.0\n' });

    const records = await org.run(
      'SELECT a.name, convertCurrency(AnnualRevenue) revenue, FORMAT(AnnualRevenue) shown, a.annualrevenue FROM Account a',
      { api: 'bulk2' },
    );

    expect(records).toStrictEqual([{ Name: 'Acme', revenue: 10, shown: 'USD 1,000', AnnualRevenue: 1000 }]);
  });

  it('looks up the columns of FIELDS() from the result', async () => {
    const org = await stubOrg({ csv: 'Id,Active__c\n001,true\n' });

    expect(await org.run('SELECT FIELDS(STANDARD) FROM Account', { api: 'bulk2' })).toStrictEqual([
      { Id: '001', Active__c: true },
    ]);
  });

  it('normalizes child records and aggregates', async () => {
    const child = { attributes: { type: 'Account' }, CreatedDate: '2024-01-31T09:30:00.000+0000' };
    const org = await stubOrg({
      rest: [
        {
          attributes: { type: 'Account' },
          Accounts: { totalSize: 2, done: true, records: [child, { ...child, CreatedDate: null }] },
        },
        { attributes: { type: 'AggregateResult' }, expr0: '2024-01-31T09:30:00.000+0000' },
      ],
    });

    expect(await org.run('SELECT (SELECT CreatedDate FROM Accounts) FROM Account')).toStrictEqual([
      {
        Accounts: {
          totalSize: 2,
          done: true,
          records: [{ CreatedDate: '2024-01-31T09:30:00.000Z' }, { CreatedDate: null }],
        },
      },
      { expr0: '2024-01-31T09:30:00.000Z' },
    ]);
  });

  it('rejects a query with no FROM', async () => {
    const org = await stubOrg({});

    await expect(org.run('SELECT Id')).rejects.toMatchObject({ name: 'InvalidQueryError' });
  });
});
