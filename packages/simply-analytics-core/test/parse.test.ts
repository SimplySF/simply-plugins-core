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
import { parseReport, parseReportType, reportFromMetadata } from '../src/parse.js';
import { fixtureReport, reportXml } from './fixtures.js';

describe('parseReport', () => {
  it('reads every element the converter uses from a retrieved report', () => {
    const report = fixtureReport('Fx_Opp_Tabular');
    expect(report).toMatchObject({
      name: 'Fx Opp Tabular',
      reportType: 'Opportunity',
      format: 'Tabular',
      scope: 'user',
      sortColumn: 'AMOUNT',
      sortOrder: 'Desc',
      timeFrameFilter: { dateColumn: 'CLOSE_DATE', interval: 'INTERVAL_CURFY' },
      params: [
        { name: 'open', value: 'open' },
        { name: 'probability', value: 'gt50' },
        { name: 'co', value: '1' },
      ],
    });
    expect(report.columns.map((column) => column.field)).toHaveLength(8);
    expect(report.filter?.booleanFilter).toBe('1 AND (2 OR 3) AND 4');
    expect(report.filter?.criteriaItems[0]).toEqual({
      column: 'STAGE_NAME',
      operator: 'equals',
      value: 'Prospecting,Qualification',
      columnToColumn: false,
    });
  });

  it('keeps a single repeated element as an array, and the Day granularity Salesforce adds', () => {
    const report = fixtureReport('Fx_Opp_Matrix');
    expect(report.columns).toEqual([{ field: 'AMOUNT', aggregateTypes: ['Sum'] }]);
    expect(report.groupingsDown).toEqual([{ field: 'STAGE_NAME', sortOrder: 'Asc', dateGranularity: 'Day' }]);
    expect(report.groupingsAcross).toEqual([
      { field: 'CLOSE_DATE', sortOrder: 'Asc', dateGranularity: 'FiscalQuarter' },
    ]);
  });

  it('reads cross filters, including one with no conditions', () => {
    expect(fixtureReport('Fx_Acct_Cross').crossFilters).toEqual([
      {
        operation: 'with',
        primaryTableColumn: 'ACCOUNT_ID',
        relatedTable: 'Opportunity',
        relatedTableJoinColumn: 'Account',
        criteriaItems: [{ column: 'Amount', operator: 'greaterThan', value: '100', columnToColumn: false }],
      },
      {
        operation: 'without',
        primaryTableColumn: 'ACCOUNT_ID',
        relatedTable: 'Case',
        relatedTableJoinColumn: 'Account',
        criteriaItems: [],
      },
    ]);
  });

  it('reads buckets, formulas, summary formulas and the row limit by developer name', () => {
    const xml = reportXml('Fx_Opp_Summary').replace(
      '<format>',
      '<buckets><developerName>BucketField_1</developerName></buckets><customDetailFormulas><developerName>CDF1</developerName></customDetailFormulas><aggregates><developerName>FORMULA1</developerName></aggregates><rowLimit>50</rowLimit><format>',
    );
    expect(parseReport(xml)).toMatchObject({
      buckets: ['BucketField_1'],
      customDetailFormulas: ['CDF1'],
      aggregates: ['FORMULA1'],
      rowLimit: 50,
    });
  });

  it('reads the object form readMetadata returns, with booleans and arrays already typed', () => {
    const report = reportFromMetadata({
      fullName: 'F/R',
      name: 'R',
      reportType: 'AccountList',
      format: 'Tabular',
      columns: [{ field: 'ACCOUNT.NAME', aggregateTypes: [] }],
      filter: { criteriaItems: [{ column: 'INDUSTRY', operator: 'equals', value: 'Banking', columnToColumn: false }] },
      historicalSelector: undefined,
    });
    expect(report).toMatchObject({
      fullName: 'F/R',
      historical: false,
      filter: { criteriaItems: [{ columnToColumn: false }] },
    });
  });

  it('refuses XML that is not a report', () => {
    expect(() => parseReport('<ReportType/>')).toThrow(/isn't a Report/);
  });
});

describe('parseReportType', () => {
  it('reads the base object and nested joins', () => {
    const xml =
      '<ReportType><baseObject>Account</baseObject><join><outerJoin>false</outerJoin><relationship>Opportunities</relationship>' +
      '<join><outerJoin>true</outerJoin><relationship>OpportunityLineItems</relationship></join></join></ReportType>';
    expect(parseReportType(xml, 'Probe')).toEqual({
      name: 'Probe',
      baseObject: 'Account',
      join: {
        relationship: 'Opportunities',
        outerJoin: false,
        join: { relationship: 'OpportunityLineItems', outerJoin: true, join: undefined },
      },
    });
  });
});
