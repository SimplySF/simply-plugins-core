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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readCsvRecords } from '../src/csvFormat.js';
import { countCsvRows } from '../src/countCsvRows.js';

describe('readCsvRecords', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csv-format-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads a delimited file with CRLF endings and a BOM, and counts it the same way', async () => {
    const file = path.join(dir, 'in.csv');
    fs.writeFileSync(file, '﻿Name\tAccount.External__c\r\nAcme, Inc\tA-1\r\nBeta\t\r\n');

    const records = [];
    for await (const record of readCsvRecords(file, { columnDelimiter: 'TAB' })) records.push(record);

    expect(records).toStrictEqual([
      { Name: 'Acme, Inc', 'Account.External__c': 'A-1' },
      { Name: 'Beta', 'Account.External__c': '' },
    ]);
    expect(await countCsvRows(file, { columnDelimiter: 'TAB' })).toBe(2);
  });

  it('rejects when the file cannot be read', async () => {
    await expect(
      (async () => {
        for await (const record of readCsvRecords('/no/such/file.csv')) void record;
      })(),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
