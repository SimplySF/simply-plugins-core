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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Connection } from '@salesforce/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportRecords, selectColumns } from '../src/exportRecords.js';

const streamBulkQuery = vi.hoisted(() => vi.fn());
vi.mock('@simplysf/simply-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@simplysf/simply-core')>()),
  streamBulkQuery,
}));

describe('selectColumns', () => {
  it.each([
    ['SELECT Id, Name FROM Account', ['Id', 'Name']],
    ["select id,  Owner.Name\nfrom Account where Name = 'a, b FROM c'", ['id', 'Owner.Name']],
    [
      'SELECT toLabel(Status), convertCurrency(Amount) amt, FORMAT(CloseDate) FROM Opportunity',
      ['Status', 'amt', 'CloseDate'],
    ],
    [
      'SELECT StageName, COUNT(Id), SUM(Amount) total, MAX(Amount) FROM Opportunity GROUP BY StageName',
      ['StageName', 'expr0', 'total', 'expr1'],
    ],
  ])('%s', (soql, columns) => {
    expect(selectColumns(soql)).toStrictEqual(columns);
  });

  it.each([
    ['SELECT Id, (SELECT Id FROM Contacts) FROM Account', 'SubqueryNotSupportedError'],
    ['SELECT TYPEOF What WHEN Account THEN Name END FROM Event', 'TypeofNotSupportedError'],
    ['Id FROM Account', 'InvalidQueryError'],
    ['SELECT Id', 'InvalidQueryError'],
  ])('rejects %s', (soql, name) => {
    expect(() => selectColumns(soql)).toThrow(expect.objectContaining({ name }) as Error);
  });
});

describe('exportRecords', () => {
  let dir: string;
  let outputPath: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'export-records-'));
    outputPath = path.join(dir, 'out.csv');
    streamBulkQuery.mockReset();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function restConnection(records: Array<Record<string, unknown>>) {
    const queries: string[] = [];
    const connection = {
      query: (soql: string) => {
        queries.push(soql);
        return Promise.resolve({ totalSize: records.length, records: [] });
      },
      autoFetchQuery: (soql: string) => {
        queries.push(soql);
        return Promise.resolve({ records });
      },
    } as unknown as Connection;
    return { connection, queries };
  }

  it('writes the query columns over REST, matching case and keeping a null parent column', async () => {
    const { connection, queries } = restConnection([
      { attributes: {}, Id: '001A', Name: 'Acme', Owner: { attributes: {}, Name: 'Ada' } },
      { attributes: {}, Id: '001B', Name: 'Beta', Owner: null },
    ]);

    const result = await exportRecords(connection, 'SELECT id, name, Owner.Name FROM Account', outputPath, {
      api: 'rest',
    });

    expect(fs.readFileSync(outputPath, 'utf8')).toBe('id,name,Owner.Name\n001A,Acme,Ada\n001B,Beta,\n');
    expect(result).toStrictEqual({ jobId: undefined, recordCount: 2, columns: ['id', 'name', 'Owner.Name'] });
    expect(queries[0]).toMatch(/^SELECT COUNT\(\)/);
    expect(streamBulkQuery).not.toHaveBeenCalled();
  });

  it('applies the column delimiter and line ending', async () => {
    const { connection } = restConnection([{ Id: '001A', Name: 'a;b' }]);

    await exportRecords(connection, 'SELECT Id, Name FROM Account', outputPath, {
      columnDelimiter: 'SEMICOLON',
      lineEnding: 'CRLF',
    });

    expect(fs.readFileSync(outputPath, 'utf8')).toBe('Id;Name\r\n001A;"a;b"\r\n');
  });

  it('streams Bulk API 2.0 results without a COUNT() query, and reports the job', async () => {
    streamBulkQuery.mockResolvedValue({
      jobId: '750Q',
      numberRecordsProcessed: 1,
      stream: Readable.from(['"Id","Owner.Name"\n', '"001A","Ada"\n']),
    });
    const { connection, queries } = restConnection([]);

    const result = await exportRecords(connection, 'SELECT Id, Owner.Name FROM Account', outputPath, {
      api: 'bulk2',
      scanAll: true,
      waitTimeout: 1000,
    });

    expect(fs.readFileSync(outputPath, 'utf8')).toBe('Id,Owner.Name\n001A,Ada\n');
    expect(result).toMatchObject({ jobId: '750Q', recordCount: 1 });
    expect(queries).toStrictEqual([]);
    expect(streamBulkQuery).toHaveBeenCalledWith(connection, 'SELECT Id, Owner.Name FROM Account', {
      scanAll: true,
      pollInterval: 5000,
      pollTimeout: 1000,
    });
  });

  it('rejects a subquery before making any request', async () => {
    const { connection, queries } = restConnection([]);
    await expect(
      exportRecords(connection, 'SELECT Id, (SELECT Id FROM Contacts) FROM Account', outputPath),
    ).rejects.toMatchObject({ name: 'SubqueryNotSupportedError' });
    expect(queries).toStrictEqual([]);
  });

  it('rejects when a Bulk API 2.0 result page fails', async () => {
    async function* failing() {
      yield '"Id"\n"001A"\n';
      throw new Error('page failed');
    }
    streamBulkQuery.mockResolvedValue({ jobId: '750Q', numberRecordsProcessed: 1, stream: Readable.from(failing()) });
    const { connection } = restConnection([]);

    await expect(exportRecords(connection, 'SELECT Id FROM Account', outputPath, { api: 'bulk2' })).rejects.toThrow(
      'page failed',
    );
  });
});
