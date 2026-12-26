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

/* eslint-disable camelcase -- Salesforce field names and Bulk API result columns */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import type { Connection } from '@salesforce/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  estimateImportRequests,
  importRecords,
  validateImportColumns,
  validateImportOptions,
} from '../src/importRecords.js';
import { toRestRecord } from '../src/importValues.js';
import type { CsvRecord } from '../src/csvFormat.js';
import type { ImportRecordResult, ImportRecordsOptions } from '../src/importTypes.js';

async function* toAsync(records: CsvRecord[]): AsyncGenerator<CsvRecord> {
  for (const record of records) yield record;
}

async function collect<R>(results: AsyncIterable<ImportRecordResult<R>>): Promise<Array<ImportRecordResult<R>>> {
  const all: Array<ImportRecordResult<R>> = [];
  for await (const result of results) all.push(result);
  return all;
}

function rows(count: number, make: (index: number) => CsvRecord = (index) => ({ Name: `Acct ${index}` })): CsvRecord[] {
  return Array.from({ length: count }, (_, index) => make(index));
}

function errorName(fn: () => void): string | undefined {
  try {
    fn();
  } catch (error) {
    return (error as Error).name;
  }
  return undefined;
}

const base: ImportRecordsOptions = { sobject: 'Account', operation: 'insert', api: 'rest' };

describe('validateImportOptions', () => {
  it.each([
    [{ api: 'bulk2', batchSize: 100 }, 'BatchSizeNotSupportedError'],
    [{ api: 'rest', batchSize: 201 }, 'InvalidBatchSizeError'],
    [{ api: 'bulk', batchSize: 10_001 }, 'InvalidBatchSizeError'],
    [{ api: 'rest', batchSize: 0 }, 'InvalidBatchSizeError'],
    [{ api: 'rest', batchSize: 1.5 }, 'InvalidBatchSizeError'],
    [{ api: 'rest', serial: true }, 'SerialNotSupportedError'],
    [{ api: 'bulk2', serial: true }, 'SerialNotSupportedError'],
    [{ operation: 'upsert' }, 'MissingExternalIdError'],
    [{ externalIdField: 'Ext__c' }, 'ExternalIdNotAllowedError'],
    [{ api: 'rest', operation: 'hard-delete' }, 'HardDeleteNotSupportedError'],
  ] as Array<[Partial<ImportRecordsOptions>, string]>)('rejects %o with %s', (overrides, name) => {
    expect(errorName(() => validateImportOptions({ ...base, ...overrides }))).toBe(name);
  });

  it.each([
    { api: 'rest', batchSize: 1 },
    { api: 'rest', batchSize: 200 },
    { api: 'bulk', batchSize: 10_000, serial: true },
    { api: 'bulk2', operation: 'hard-delete' },
    { api: 'bulk', operation: 'upsert', externalIdField: 'Ext__c' },
  ] as Array<Partial<ImportRecordsOptions>>)('accepts %o', (overrides) => {
    expect(errorName(() => validateImportOptions({ ...base, ...overrides }))).toBeUndefined();
  });
});

describe('validateImportColumns', () => {
  it('needs an Id column for update and the deletes, in any case', () => {
    for (const operation of ['update', 'delete', 'hard-delete'] as const) {
      expect(errorName(() => validateImportColumns({ ...base, operation }, ['Name']))).toBe('MissingIdColumnError');
      expect(errorName(() => validateImportColumns({ ...base, operation }, ['ID', 'Name']))).toBeUndefined();
    }
  });

  it('needs the external ID column for an upsert', () => {
    const options: ImportRecordsOptions = { ...base, operation: 'upsert', externalIdField: 'Ext__c' };
    expect(errorName(() => validateImportColumns(options, ['Name']))).toBe('MissingExternalIdColumnError');
    expect(errorName(() => validateImportColumns(options, ['ext__C']))).toBeUndefined();
  });
});

describe('estimateImportRequests', () => {
  it('counts one request per REST batch', () => {
    expect(estimateImportRequests('rest', 450, 200)).toBe(3);
    expect(estimateImportRequests('rest', 450)).toBe(3);
    expect(estimateImportRequests('rest', 450, 50)).toBe(9);
  });

  it('adds opening and closing the job for Bulk API v1', () => {
    expect(estimateImportRequests('bulk', 25_000)).toBe(5);
    expect(estimateImportRequests('bulk', 25_000, 2000)).toBe(15);
  });

  it('is fixed for Bulk API 2.0', () => {
    expect(estimateImportRequests('bulk2', 1_000_000)).toBe(3);
  });
});

describe('toRestRecord', () => {
  it('nests dotted relationship columns, keeps blanks, and normalizes Id', () => {
    expect(
      toRestRecord({
        id: '001',
        Name: 'Acme',
        Description: '',
        'Parent.External__c': 'P-1',
        'Owner.Manager.Ext__c': 'M',
      }),
    ).toStrictEqual({
      Id: '001',
      Name: 'Acme',
      Description: '',
      Parent: { External__c: 'P-1' },
      Owner: { Manager: { Ext__c: 'M' } },
    });
  });
});

type RestCall = { method: string; records: unknown[]; extIdField?: string; allOrNone: boolean };
type RestResult = { success: boolean; id?: string; created?: boolean; errors: unknown[] };

function restConnection(
  respond: (call: RestCall) => RestResult[] | Error = (call) =>
    call.records.map((_, index) => ({ success: true, id: `id${index}`, errors: [] })),
) {
  const calls: RestCall[] = [];
  const handle = (call: RestCall): Promise<RestResult[]> => {
    calls.push(call);
    const result = respond(call);
    return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
  };
  const connection = {
    sobject: () => ({
      create: (records: unknown[], options: { allOrNone: boolean }) =>
        handle({ method: 'create', records, ...options }),
      update: (records: unknown[], options: { allOrNone: boolean }) =>
        handle({ method: 'update', records, ...options }),
      upsert: (records: unknown[], extIdField: string, options: { allOrNone: boolean }) =>
        handle({ method: 'upsert', records, extIdField, ...options }),
      destroy: (records: unknown[], options: { allOrNone: boolean }) =>
        handle({ method: 'destroy', records, ...options }),
    }),
  } as unknown as Connection;
  return { connection, calls };
}

describe('importRecords over REST', () => {
  it('sends batchSize records per request, one request per batch, partial success allowed', async () => {
    const { connection, calls } = restConnection();

    const results = await collect(importRecords(connection, toAsync(rows(450)), { ...base, batchSize: 200 }));

    expect(calls.map((call) => call.records.length)).toStrictEqual([200, 200, 50]);
    expect(calls.every((call) => call.method === 'create' && call.allOrNone === false)).toBe(true);
    expect(results).toHaveLength(450);
    expect(results[449]).toMatchObject({ record: { Name: 'Acct 449' }, success: true, id: 'id49', created: true });
  });

  it('defaults to 200 per request', async () => {
    const { connection, calls } = restConnection();
    await collect(importRecords(connection, toAsync(rows(201)), base));
    expect(calls.map((call) => call.records.length)).toStrictEqual([200, 1]);
  });

  it('puts each record error on the right input row', async () => {
    const { connection } = restConnection((call) =>
      call.records.map((_, index) =>
        index === 1
          ? {
              success: false,
              errors: [
                { errorCode: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing', fields: ['Name'] },
              ],
            }
          : { success: true, id: `id${index}`, errors: [] },
      ),
    );

    const results = await collect(importRecords(connection, toAsync(rows(3)), base));

    expect(results.map((result) => result.success)).toStrictEqual([true, false, true]);
    expect(results[1]).toMatchObject({
      record: { Name: 'Acct 1' },
      error: 'REQUIRED_FIELD_MISSING: Required fields are missing (Name)',
      errors: [{ code: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing', fields: ['Name'] }],
    });
  });

  it('fails a whole batch whose request fails, then carries on', async () => {
    let call = 0;
    const { connection, calls } = restConnection((restCall) =>
      call++ === 0
        ? new Error('INVALID_SESSION_ID')
        : restCall.records.map(() => ({ success: true, id: 'x', errors: [] })),
    );

    const results = await collect(importRecords(connection, toAsync(rows(3)), { ...base, batchSize: 2 }));

    expect(calls).toHaveLength(2);
    expect(results.map((result) => [result.success, result.error])).toStrictEqual([
      [false, 'INVALID_SESSION_ID'],
      [false, 'INVALID_SESSION_ID'],
      [true, undefined],
    ]);
  });

  it('maps update, upsert, and delete to their calls', async () => {
    const { connection, calls } = restConnection();
    const input = [{ Id: '001A', Ext__c: 'E1', Name: 'A' }];

    await collect(importRecords(connection, toAsync(input), { ...base, operation: 'update' }));
    await collect(
      importRecords(connection, toAsync(input), { ...base, operation: 'upsert', externalIdField: 'Ext__c' }),
    );
    await collect(importRecords(connection, toAsync(input), { ...base, operation: 'delete' }));

    expect(calls.map((call) => call.method)).toStrictEqual(['update', 'upsert', 'destroy']);
    expect(calls[1].extIdField).toBe('Ext__c');
    expect(calls[2].records).toStrictEqual(['001A']);
  });

  it('reports created only when the API says so on upsert, and never for update', async () => {
    const { connection } = restConnection((call) =>
      call.records.map(() => ({
        success: true,
        id: 'x',
        created: call.method === 'upsert' ? false : undefined,
        errors: [],
      })),
    );
    const input = [{ Id: '001A', Ext__c: 'E1' }];

    const [upserted] = await collect(
      importRecords(connection, toAsync(input), { ...base, operation: 'upsert', externalIdField: 'Ext__c' }),
    );
    const [updated] = await collect(importRecords(connection, toAsync(input), { ...base, operation: 'update' }));

    expect(upserted.created).toBe(false);
    expect(updated.created).toBe(false);
  });

  it('makes no request for an empty file', async () => {
    const { connection, calls } = restConnection();
    expect(await collect(importRecords(connection, toAsync([]), base))).toStrictEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('checks columns before any request', async () => {
    const { connection, calls } = restConnection();
    await expect(
      collect(importRecords(connection, toAsync(rows(3)), { ...base, operation: 'update' })),
    ).rejects.toThrow(/Id column/);
    expect(calls).toHaveLength(0);
  });
});

type BatchBehavior = (records: CsvRecord[]) => Promise<unknown>;

function bulkV1Connection(
  behavior: BatchBehavior = (records) =>
    Promise.resolve(records.map((_, index) => ({ id: `v1id${index}`, success: true, created: true, errors: [] }))),
) {
  const state = {
    jobOptions: undefined as unknown,
    operation: undefined as unknown,
    batches: [] as CsvRecord[][],
    pollTimeouts: [] as number[],
    closed: 0,
    jobIdsReported: [] as string[],
  };
  const connection = {
    bulk: {
      createJob: (_sobject: string, operation: string, options: unknown) => {
        state.operation = operation;
        state.jobOptions = options;
        const listeners: Array<() => void> = [];
        const job = {
          id: null as string | null,
          on: (_event: string, listener: () => void) => listeners.push(listener),
          createBatch: () => {
            if (!job.id) {
              job.id = '750JOB';
              listeners.forEach((listener) => listener());
            }
            let queued: (() => void) | undefined;
            const batch = {
              id: `751B${state.batches.length}`,
              on: (_event: string, listener: () => void) => {
                queued = listener;
              },
              poll: (_interval: number, timeout: number) => state.pollTimeouts.push(timeout),
              execute: (records: CsvRecord[]) => {
                state.batches.push(records);
                queued?.();
                return behavior(records);
              },
            };
            return batch;
          },
          close: () => {
            state.closed++;
            return Promise.resolve();
          },
        };
        return job;
      },
    },
  } as unknown as Connection;
  return { connection, state };
}

describe('importRecords over Bulk API v1', () => {
  const bulk: ImportRecordsOptions = { ...base, api: 'bulk' };

  it('splits the job into batchSize batches and closes it', async () => {
    const { connection, state } = bulkV1Connection();

    const results = await collect(importRecords(connection, toAsync(rows(25)), { ...bulk, batchSize: 10 }));

    expect(state.batches.map((batch) => batch.length)).toStrictEqual([10, 10, 5]);
    expect(state.closed).toBe(1);
    expect(results).toHaveLength(25);
    expect(results[24]).toMatchObject({ record: { Name: 'Acct 24' }, success: true, id: 'v1id4', created: true });
  });

  it('runs serially when asked, in parallel otherwise, and passes the external ID', async () => {
    const serial = bulkV1Connection();
    await collect(importRecords(serial.connection, toAsync(rows(1)), { ...bulk, serial: true }));
    expect(serial.state.jobOptions).toMatchObject({ concurrencyMode: 'Serial' });

    const parallel = bulkV1Connection();
    await collect(
      importRecords(parallel.connection, toAsync([{ Ext__c: 'E' }]), {
        ...bulk,
        operation: 'upsert',
        externalIdField: 'Ext__c',
      }),
    );
    expect(parallel.state.jobOptions).toMatchObject({ concurrencyMode: 'Parallel', extIdField: 'Ext__c' });
  });

  it('sends only Id for a hard delete', async () => {
    const { connection, state } = bulkV1Connection();
    await collect(
      importRecords(connection, toAsync([{ id: '001A', Name: 'x' }]), { ...bulk, operation: 'hard-delete' }),
    );
    expect(state.operation).toBe('hardDelete');
    expect(state.batches[0]).toStrictEqual([{ Id: '001A' }]);
  });

  it('reports the job ID once the job exists', async () => {
    const { connection } = bulkV1Connection();
    const jobIds: string[] = [];
    await collect(importRecords(connection, toAsync(rows(1)), { ...bulk, onJob: (id) => jobIds.push(id) }));
    expect(jobIds).toStrictEqual(['750JOB']);
  });

  it('fails every record of a failed batch, keeps the others, and still closes the job', async () => {
    let batch = 0;
    const { connection, state } = bulkV1Connection((records) =>
      batch++ === 0
        ? Promise.reject(new Error('InvalidBatch : Field name not found : Nme'))
        : Promise.resolve(records.map(() => ({ id: 'x', success: true, created: true, errors: [] }))),
    );

    const results = await collect(importRecords(connection, toAsync(rows(4)), { ...bulk, batchSize: 2 }));

    expect(results.map((result) => result.success)).toStrictEqual([false, false, true, true]);
    expect(results[0].error).toBe('Batch failed: InvalidBatch : Field name not found : Nme');
    expect(state.closed).toBe(1);
  });

  it('explains a batch that outlived the wait, naming the job and batch', async () => {
    const timeout = Object.assign(new Error('Polling time out'), { name: 'PollingTimeout' });
    const { connection } = bulkV1Connection(() => Promise.reject(timeout));

    const [result] = await collect(importRecords(connection, toAsync(rows(1)), bulk));

    expect(result.error).toMatch(/^Not processed within the wait time\. Bulk API job 750JOB, batch 751B0/);
  });

  it('shares one deadline across batches', async () => {
    const { connection, state } = bulkV1Connection();
    await collect(importRecords(connection, toAsync(rows(3)), { ...bulk, batchSize: 1, waitTimeout: 60_000 }));
    expect(state.pollTimeouts).toHaveLength(3);
    expect(state.pollTimeouts.every((timeout) => timeout > 0 && timeout <= 60_000)).toBe(true);
  });

  it('gives every row in a batch the same columns', async () => {
    const { connection, state } = bulkV1Connection();
    const input: CsvRecord[] = [{ Name: 'A' }, { Name: 'B', Phone: '1' }];

    const results = await collect(importRecords(connection, toAsync(input), bulk));

    expect(state.batches[0]).toStrictEqual([
      { Name: 'A', Phone: '' },
      { Name: 'B', Phone: '1' },
    ]);
    expect(results.map((result) => result.record)).toStrictEqual(input);
  });

  it('sends #N/A for a null, to clear the field', async () => {
    const { connection, state } = bulkV1Connection();
    await collect(importRecords(connection, [{ Name: 'A', Phone: null }], bulk));

    expect(state.batches[0]).toStrictEqual([{ Name: 'A', Phone: '#N/A' }]);
  });

  it('puts per-record errors on the right rows', async () => {
    const { connection } = bulkV1Connection((records) =>
      Promise.resolve(
        records.map((_, index) =>
          index === 0
            ? { id: null, success: false, created: false, errors: ['DUPLICATE_VALUE:duplicate value found'] }
            : { id: 'x', success: true, created: false, errors: [] },
        ),
      ),
    );

    const results = await collect(importRecords(connection, toAsync(rows(2)), bulk));

    expect(results[0]).toMatchObject({
      success: false,
      error: 'DUPLICATE_VALUE:duplicate value found',
      errors: [{ code: 'DUPLICATE_VALUE', message: 'duplicate value found', fields: [] }],
    });
    expect(results[1]).toMatchObject({ success: true, created: false });
  });
});

type V2Results = {
  successfulResults: CsvRecord[];
  failedResults: CsvRecord[];
  unprocessedRecords: CsvRecord[] | string;
};

function bulkV2Connection(results: V2Results, pollError?: Error) {
  const state = { jobOptions: undefined as unknown, uploaded: '', pollArgs: [] as number[], calls: [] as string[] };
  const connection = {
    bulk2: {
      createJob: (options: unknown) => {
        state.jobOptions = options;
        return {
          id: '750V2',
          open: () => Promise.resolve(),
          uploadData: async (input: Readable) => {
            for await (const chunk of input) state.uploaded += String(chunk);
          },
          close: () => {
            state.calls.push('close');
            return Promise.resolve();
          },
          abort: () => {
            state.calls.push('abort');
            return Promise.resolve();
          },
          poll: (interval: number, timeout: number) => {
            state.pollArgs.push(interval, timeout);
            return pollError ? Promise.reject(pollError) : Promise.resolve();
          },
          getAllResults: () => Promise.resolve(results),
        };
      },
    },
  } as unknown as Connection;
  return { connection, state };
}

describe('importRecords over Bulk API 2.0', () => {
  const bulk2: ImportRecordsOptions = { ...base, api: 'bulk2' };

  it('uploads comma-separated CSV and maps every kind of result', async () => {
    const { connection, state } = bulkV2Connection({
      successfulResults: [{ sf__Id: '001A', sf__Created: 'true', Name: 'A' }],
      failedResults: [
        { sf__Id: '', sf__Error: 'REQUIRED_FIELD_MISSING:Required fields are missing: [Name]:Name --', Name: '' },
      ],
      unprocessedRecords: 'Name\nC\n',
    });

    const results = await collect(
      importRecords(connection, toAsync([{ Name: 'A' }, { Name: '' }, { Name: 'C' }]), {
        ...bulk2,
        waitTimeout: 1000,
        pollInterval: 10,
      }),
    );

    expect(state.uploaded).toBe('Name\nA\n\nC\n');
    expect(state.jobOptions).toMatchObject({ object: 'Account', operation: 'insert', columnDelimiter: 'COMMA' });
    expect(state.pollArgs).toStrictEqual([10, 1000]);
    expect(results).toStrictEqual([
      { record: { Name: 'A' }, success: true, id: '001A', created: true },
      {
        record: { Name: '' },
        success: false,
        id: undefined,
        error: 'REQUIRED_FIELD_MISSING:Required fields are missing: [Name]:Name --',
        errors: [{ code: 'REQUIRED_FIELD_MISSING', message: 'Required fields are missing: [Name]', fields: ['Name'] }],
      },
      {
        record: { Name: 'C' },
        success: false,
        error: 'Not processed: Bulk API 2.0 job 750V2 stopped before reaching it.',
        errors: [
          {
            code: 'NOT_PROCESSED',
            message: 'Not processed: Bulk API 2.0 job 750V2 stopped before reaching it.',
            fields: [],
          },
        ],
      },
    ]);
  });

  it('names the job when it does not complete', async () => {
    const { connection } = bulkV2Connection(
      { successfulResults: [], failedResults: [], unprocessedRecords: [] },
      new Error('Polling timed out'),
    );

    await expect(collect(importRecords(connection, toAsync(rows(1)), bulk2))).rejects.toMatchObject({
      name: 'BulkJobIncompleteError',
      message: "Bulk API 2.0 job 750V2 didn't complete: Polling timed out",
    });
  });

  const noResults: V2Results = { successfulResults: [], failedResults: [], unprocessedRecords: [] };

  it('uploads a column that first appears after the first row', async () => {
    const { connection, state } = bulkV2Connection(noResults);
    await collect(importRecords(connection, toAsync([{ Name: 'A' }, { Name: 'B', Phone: '1' }]), bulk2));
    expect(state.uploaded).toBe('Name,Phone\nA,\nB,1\n');
  });

  it('aborts the job when a column first appears past the rows read ahead', async () => {
    const { connection, state } = bulkV2Connection(noResults);
    const input: CsvRecord[] = [...rows(2000), { Name: 'B', Phone: '1' }];

    await expect(collect(importRecords(connection, toAsync(input), bulk2))).rejects.toMatchObject({
      name: 'UnexpectedColumnError',
      message: 'Row 2001 has a Phone column, which none of the first 2000 rows have.',
    });
    expect(state.calls).toStrictEqual(['abort']);
  });

  it('streams rows past the ones read ahead', async () => {
    const { connection, state } = bulkV2Connection(noResults);
    await collect(importRecords(connection, toAsync(rows(2500)), bulk2));
    expect(state.uploaded.trimEnd().split('\n')).toHaveLength(2501);
    expect(state.calls).toStrictEqual(['close']);
  });

  it('aborts the job and reports the cause when the input fails partway', async () => {
    const { connection, state } = bulkV2Connection(noResults);
    async function* failing(): AsyncGenerator<CsvRecord> {
      yield* rows(2000);
      throw new Error('disk error');
    }

    await expect(collect(importRecords(connection, failing(), bulk2))).rejects.toThrow('disk error');
    expect(state.calls).toStrictEqual(['abort']);
  });
});

describe('importRecords with JavaScript values', () => {
  const noResults: V2Results = { successfulResults: [], failedResults: [], unprocessedRecords: [] };
  type Input = Record<string, unknown>;

  const when = new Date('2024-01-31T09:30:00Z');
  const typed: Input = {
    attributes: { type: 'Account', url: '/a' },
    Name: 'Acme',
    Cleared__c: null,
    NotAvailable__c: '#N/A',
    Blank__c: '',
    Missing__c: undefined,
    Active__c: false,
    Employees: 0,
    Revenue: 1.5,
    When__c: when,
    Parent: { External__c: 'P-1' },
    'Owner.Ext__c': 'O-1',
  };
  const asCsv = {
    Name: 'Acme',
    Cleared__c: '#N/A',
    NotAvailable__c: '#N/A',
    Blank__c: '',
    Active__c: 'false',
    Employees: '0',
    Revenue: '1.5',
    When__c: '2024-01-31T09:30:00.000Z',
    'Parent.External__c': 'P-1',
    'Owner.Ext__c': 'O-1',
  };

  it('sends REST its own types, null and blanks included', async () => {
    const { connection, calls } = restConnection();

    const [result] = await collect(importRecords(connection, [typed], base));

    expect(calls[0].records).toStrictEqual([
      {
        Name: 'Acme',
        Cleared__c: null,
        NotAvailable__c: '#N/A',
        Blank__c: '',
        Active__c: false,
        Employees: 0,
        Revenue: 1.5,
        When__c: '2024-01-31T09:30:00.000Z',
        Parent: { External__c: 'P-1' },
        Owner: { Ext__c: 'O-1' },
      },
    ]);
    expect(result.record).toBe(typed);
  });

  it('sends Bulk API v1 text', async () => {
    const { connection, state } = bulkV1Connection();

    const [result] = await collect(importRecords(connection, [typed], { ...base, api: 'bulk' }));

    expect(state.batches[0]).toStrictEqual([asCsv]);
    expect(result.record).toBe(typed);
  });

  it('sends Bulk API 2.0 text', async () => {
    const { connection, state } = bulkV2Connection(noResults);

    await collect(importRecords(connection, [typed], { ...base, api: 'bulk2' }));

    expect(state.uploaded).toBe(`${Object.keys(asCsv).join(',')}\n${Object.values(asCsv).join(',')}\n`);
  });

  const good = { Name: 'Good' };
  const alsoGood = { Name: 'Also good' };
  const mixed: Input[] = [good, { Name: 'Bad', Revenue: NaN }, alsoGood];
  const invalid = {
    success: false,
    error: "Revenue: NaN isn't a number Salesforce can store.",
    errors: [
      { code: 'INVALID_VALUE', message: "Revenue: NaN isn't a number Salesforce can store.", fields: ['Revenue'] },
    ],
  };

  it.each([
    ['REST', 'rest'],
    ['Bulk API v1', 'bulk'],
  ] as const)('fails only the record with an unusable value over %s, and keeps results lined up', async (_, api) => {
    const rest = restConnection();
    const v1 = bulkV1Connection();
    const connection = { ...rest.connection, ...v1.connection } as unknown as Connection;

    const results = await collect(importRecords(connection, mixed, { ...base, api }));

    expect(api === 'rest' ? rest.calls[0].records : v1.state.batches[0]).toStrictEqual([good, alsoGood]);
    expect(results.map((result) => result.record)).toStrictEqual(mixed);
    expect(results.map((result) => result.success)).toStrictEqual([true, false, true]);
    expect(results[1]).toMatchObject(
      api === 'rest' ? { ...invalid, error: `INVALID_VALUE: ${invalid.error} (Revenue)` } : invalid,
    );
  });

  it('fails only the record with an unusable value over Bulk API 2.0', async () => {
    const { connection, state } = bulkV2Connection(noResults);

    const results = await collect(importRecords(connection, mixed, { ...base, api: 'bulk2' }));

    expect(state.uploaded).toBe('Name\nGood\nAlso good\n');
    expect(results).toStrictEqual([{ record: mixed[1], ...invalid }]);
  });

  it.each(['rest', 'bulk', 'bulk2'] as const)('sends nothing over %s when no record is usable', async (api) => {
    const rest = restConnection();
    const v1 = bulkV1Connection();
    const v2 = bulkV2Connection(noResults);
    const connection = { ...rest.connection, ...v1.connection, ...v2.connection } as unknown as Connection;

    const results = await collect(importRecords(connection, [mixed[1]], { ...base, api }));

    expect(results).toHaveLength(1);
    expect(results[0].success).toBe(false);
    expect(rest.calls).toHaveLength(0);
    expect(v1.state.batches).toHaveLength(0);
    expect(v1.state.closed).toBe(0);
    expect(v2.state.jobOptions).toBeUndefined();
  });

  it.each([
    [Infinity, 'Infinity'],
    [['a'], 'An array'],
    [new Date('nope'), 'invalid'],
    [new Map(), 'type object'],
    [10n, 'type bigint'],
  ])('rejects %o', (value, message) => {
    expect(() => toRestRecord({ Parent: { Ext__c: value } })).toThrow(message);
    expect(() => toRestRecord({ Parent: { Ext__c: value } })).toThrow('Parent.Ext__c');
  });

  it("returns the caller's own records over Bulk API 2.0 with matchInput, whatever the result order", async () => {
    const { connection } = bulkV2Connection({
      successfulResults: [
        { sf__Id: '3', sf__Created: 'true', Name: 'B', Rank: '#N/A', Note: '' },
        { sf__Id: '1', sf__Created: 'true', Name: 'A', Rank: '1', Note: '' },
        { sf__Id: '2', sf__Created: 'true', Name: 'A', Rank: '1', Note: '' },
      ],
      failedResults: [{ sf__Id: '', sf__Error: 'odd', Name: 'changed', Rank: '', Note: '' }],
      unprocessedRecords: 'Name,Rank,Note\nC,,x\n',
    });
    const input: Input[] = [
      { Name: 'A', Rank: 1 },
      { Name: 'B', Rank: null },
      { Name: 'A', Rank: 1 },
      { Name: 'C', Note: 'x' },
    ];

    const results = await collect(importRecords(connection, input, { ...base, api: 'bulk2', matchInput: true }));

    expect(results[0].record).toBe(input[1]);
    // Identical rows each get a record of their own.
    expect(new Set([results[1].record, results[2].record])).toStrictEqual(new Set([input[0], input[2]]));
    // A row that matches nothing keeps Salesforce's copy.
    expect(results[3]).toMatchObject({
      record: { Name: 'changed' },
      errors: [{ code: 'UNKNOWN_ERROR', message: 'odd', fields: [] }],
    });
    expect(results[4].record).toBe(input[3]);
  });

  it('accepts interface-typed records', async () => {
    interface Account {
      Name: string;
      Parent: { External__c: string } | null;
    }
    const accounts: Account[] = [{ Name: 'A', Parent: null }];
    const { connection, calls } = restConnection();

    await collect(importRecords(connection, accounts, base));

    expect(calls[0].records).toStrictEqual([{ Name: 'A', Parent: null }]);
  });
});

describe('importRecords from a CSV file', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-records-'));
    file = path.join(dir, 'in.csv');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each(['rest', 'bulk', 'bulk2'] as const)('reads the file and its delimiter over %s', async (api) => {
    fs.writeFileSync(file, 'Name\tParent.Ext__c\nAcme, Inc\tP-1\n');
    const rest = restConnection();
    const v1 = bulkV1Connection();
    const v2 = bulkV2Connection({ successfulResults: [], failedResults: [], unprocessedRecords: [] });
    const connection = { ...rest.connection, ...v1.connection, ...v2.connection } as unknown as Connection;

    await collect(importRecords(connection, file, { ...base, api, columnDelimiter: 'TAB' }));

    if (api === 'rest') {
      expect(rest.calls[0].records).toStrictEqual([{ Name: 'Acme, Inc', Parent: { Ext__c: 'P-1' } }]);
    } else if (api === 'bulk') {
      expect(v1.state.batches[0]).toStrictEqual([{ Name: 'Acme, Inc', 'Parent.Ext__c': 'P-1' }]);
    } else {
      expect(v2.state.uploaded).toBe('Name,Parent.Ext__c\n"Acme, Inc",P-1\n');
    }
  });

  it('rejects a missing file before any request', async () => {
    const { connection, calls } = restConnection();

    await expect(collect(importRecords(connection, path.join(dir, 'none.csv'), base))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(calls).toHaveLength(0);
  });

  it('closes the file when the caller stops early or a column is missing', async () => {
    fs.writeFileSync(file, `Name\n${'x'.repeat(100)}\n`.padEnd(5_000_000, 'Acme\n'));
    const { connection } = restConnection();
    const open = vi.spyOn(fs, 'createReadStream');

    for await (const result of importRecords(connection, file, base)) {
      expect(result.record.Name).toHaveLength(100);
      break;
    }
    await expect(collect(importRecords(connection, file, { ...base, operation: 'update' }))).rejects.toMatchObject({
      name: 'MissingIdColumnError',
    });

    // Streams close shortly after they're told to.
    await vi.waitFor(() =>
      expect(open.mock.results.map(({ value }) => (value as fs.ReadStream).destroyed)).toStrictEqual([true, true]),
    );
  });

  it('rejects a column delimiter without a file', async () => {
    const { connection, calls } = restConnection();

    await expect(
      collect(importRecords(connection, rows(1), { ...base, columnDelimiter: 'TAB' })),
    ).rejects.toMatchObject({ name: 'ColumnDelimiterNotSupportedError' });
    expect(calls).toHaveLength(0);
  });
});
