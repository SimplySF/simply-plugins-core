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

import { describe, expect, it } from 'vitest';
import { isReportId, readOrgReport } from '../src/readOrgReport.js';
import { fakeConnection } from './fixtures.js';

const REPORT = {
  fullName: 'Sales/Pipeline',
  name: 'Pipeline',
  reportType: 'Opportunity',
  format: 'Tabular',
  columns: [],
};

describe('isReportId', () => {
  it('accepts 15- and 18-character report IDs only', () => {
    expect(isReportId('00Ocb000001AbCd')).toBe(true);
    expect(isReportId('00Ocb000001AbCdEAF')).toBe(true);
    expect(isReportId('001cb000001AbCd')).toBe(false);
    expect(isReportId('Sales/Pipeline')).toBe(false);
  });
});

describe('readOrgReport', () => {
  it('reads a report by full name', async () => {
    const connection = fakeConnection({ metadata: { 'Report:Sales/Pipeline': REPORT } });
    await expect(readOrgReport(connection, ' Sales/Pipeline ')).resolves.toMatchObject({
      fullName: 'Sales/Pipeline',
      reportType: 'Opportunity',
    });
  });

  it('turns an ID into its folder and developer name', async () => {
    const connection = fakeConnection({
      queries: [
        [/FROM Report WHERE Id = '00Ocb000001AbCd'/, [{ DeveloperName: 'Pipeline', OwnerId: '00lcb000000Fold' }]],
        [/FROM Folder WHERE Id = '00lcb000000Fold'/, [{ DeveloperName: 'Sales' }]],
      ],
      metadata: { 'Report:Sales/Pipeline': REPORT },
    });
    await expect(readOrgReport(connection, '00Ocb000001AbCd')).resolves.toMatchObject({ fullName: 'Sales/Pipeline' });
  });

  it('finds unfiled public reports under unfiled$public', async () => {
    const connection = fakeConnection({
      queries: [[/FROM Report/, [{ DeveloperName: 'Pipeline', OwnerId: '00Dcb000000Org1' }]]],
      metadata: { 'Report:unfiled$public/Pipeline': REPORT },
    });
    await expect(readOrgReport(connection, '00Ocb000001AbCd')).resolves.toMatchObject({
      fullName: 'unfiled$public/Pipeline',
    });
  });

  it('says a report is not found when there is no such ID or name', async () => {
    const connection = fakeConnection({});
    await expect(readOrgReport(connection, '00Ocb000001AbCd')).rejects.toMatchObject({ name: 'ReportNotFound' });
    await expect(readOrgReport(connection, 'Sales/Nope')).rejects.toMatchObject({
      name: 'ReportNotFound',
      message: "Report Sales/Nope wasn't found.",
    });
  });

  it('says a personal-folder report is not found, and why', async () => {
    const connection = fakeConnection({
      queries: [[/FROM Report/, [{ DeveloperName: 'Mine', OwnerId: '005cb000000User' }]]],
    });
    const error = await readOrgReport(connection, '00Ocb000001AbCd').catch((caught: unknown) => caught);
    expect(error).toMatchObject({ name: 'ReportNotFound' });
    expect((error as { actions: string[] }).actions[0]).toContain('personal folder');
  });

  it('refuses a name that is neither', async () => {
    await expect(readOrgReport(fakeConnection({}), 'Pipeline')).rejects.toMatchObject({ name: 'InvalidReportName' });
  });
});
