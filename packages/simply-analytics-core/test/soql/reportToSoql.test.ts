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
import { reportToSoql } from '../../src/soql/reportToSoql.js';
import { projectSchemaResolver } from '../../src/resolvers/projectSchemaResolver.js';
import type { ReportDefinition, ReportFilterItem } from '../../src/model.js';
import type { SchemaResolver } from '../../src/schema.js';
import { fixtureReport, orgLikeResolver, PROJECT_DIR, RUNNING_USER } from '../fixtures.js';

const ME = `'${RUNNING_USER.id}'`;

/** A minimal report, for the cases no retrieved fixture covers. */
const report = (overrides: Partial<ReportDefinition>): ReportDefinition => ({
  name: 'Test',
  reportType: 'Opportunity',
  format: 'Tabular',
  columns: [{ field: 'OPPORTUNITY_NAME', aggregateTypes: [] }],
  groupingsDown: [],
  groupingsAcross: [],
  crossFilters: [],
  params: [],
  buckets: [],
  customDetailFormulas: [],
  aggregates: [],
  historical: false,
  dataCategoryFilters: false,
  ...overrides,
});

const item = (column: string, operator: string, value?: string): ReportFilterItem => ({
  column,
  operator,
  value,
  columnToColumn: false,
});

/** Only the project's report types: nothing describes any object. */
function reportTypeOnly(): SchemaResolver {
  const project = projectSchemaResolver(PROJECT_DIR);
  return { reportType: (name) => project.reportType(name), describeObject: () => Promise.resolve(undefined) };
}

const convert = (definition: ReportDefinition, aggregate = false): ReturnType<typeof reportToSoql> =>
  reportToSoql(definition, { resolver: orgLikeResolver(), aggregate });

// The expected queries below are the ones that ran against the scratch org these fixtures were
// retrieved from, each returning the same row count as the report itself.
describe('reportToSoql: retrieved reports', () => {
  it('converts filter logic, params, "My" scope, the time frame and the sort on a standard type', async () => {
    const result = await convert(fixtureReport('Fx_Opp_Tabular'));
    expect(result.soql).toBe(
      [
        'SELECT Id, Name, Account.Name, Amount, CloseDate, StageName, Owner.Name, Probe_Text__c, Account.Probe_Text__c',
        'FROM Opportunity',
        "WHERE ((StageName IN ('Prospecting', 'Qualification')) AND ((Amount > 1000) OR ((Name LIKE '%Acme%' OR Name LIKE '%Globex%'))) AND (IsClosed = FALSE))",
        '  AND CloseDate = THIS_FISCAL_YEAR',
        `  AND OwnerId = ${ME}`,
        '  AND IsClosed = FALSE',
        '  AND Probability > 50',
        'ORDER BY Amount DESC',
      ].join('\n'),
    );
    expect(result).toMatchObject({ object: 'Opportunity', mode: 'detail', warnings: [] });
    expect(result.notices).toEqual([
      `OwnerId is the ID of ${RUNNING_USER.username} (${RUNNING_USER.id}), from the report's "user" scope. The query returns that user's records.`,
    ]);
  });

  it('turns cross filters into semi- and anti-joins', async () => {
    const result = await convert(fixtureReport('Fx_Acct_Cross'));
    expect(result.soql).toBe(
      [
        'SELECT Id, Name, Industry, Owner.Name',
        'FROM Account',
        "WHERE Industry NOT IN ('Banking', 'Education')",
        '  AND CreatedDate = LAST_N_DAYS:30',
        '  AND Id IN (SELECT AccountId FROM Opportunity WHERE Amount > 100)',
        '  AND Id NOT IN (SELECT AccountId FROM Case)',
      ].join('\n'),
    );
    expect(result.warnings).toEqual([]);
  });

  it('queries an inner-joined custom report type from its deepest object, with the base owner for "My"', async () => {
    const result = await convert(fixtureReport('Fx_Crt_Inner'));
    expect(result.soql).toBe(
      [
        'SELECT Id, Account.Name, Account.Owner.Email, Name, Amount',
        'FROM Opportunity',
        'WHERE Amount >= 500',
        "  AND Account.Industry LIKE 'Tech%'",
        '  AND CloseDate = THIS_YEAR',
        `  AND Account.OwnerId = ${ME}`,
        'ORDER BY Amount DESC',
      ].join('\n'),
    );
    expect(result.mode).toBe('detail');
  });

  it('turns an outer join into a child subquery, with its filters inside', async () => {
    const outer = await convert(fixtureReport('Fx_Crt_Outer'));
    expect(outer.soql).toBe('SELECT Id, Name, (SELECT LastName, Email FROM Contacts)\nFROM Account');
    expect(outer.mode).toBe('parent-child');

    const nested = await convert(fixtureReport('Fx_Crt_ParentChild'));
    expect(nested.soql).toBe(
      [
        'SELECT Id, Account.Name, Name, (SELECT Quantity FROM OpportunityLineItems WHERE Quantity > 1)',
        'FROM Opportunity',
        'WHERE CloseDate = THIS_FISCAL_QUARTER',
      ].join('\n'),
    );
  });

  it('converts queue scope and a midnight datetime filter, and reports an unmapped column', async () => {
    const result = await convert(fixtureReport('Fx_Lead_Queue'));
    expect(result.soql).toBe(
      [
        'SELECT Id, FirstName, LastName, Company, Status',
        'FROM Lead',
        'WHERE DAY_ONLY(CreatedDate) >= 2026-01-15',
        '  AND IsConverted = FALSE',
        "  AND Owner.Type = 'Queue'",
      ].join('\n'),
    );
    expect(result.warnings).toEqual([
      {
        code: 'unmapped-column',
        element: 'column 5 (STREET_LINE1)',
        message: "STREET_LINE1 has no SOQL field in the LeadList report type's map; left out.",
      },
    ]);
  });

  it('reaches contact and account fields from a case', async () => {
    const result = await convert(fixtureReport('Fx_Case_Contacts'));
    expect(result.soql).toBe(
      [
        'SELECT Id, CaseNumber, Subject, Contact.Name, Account.Name, Status',
        'FROM Case',
        "WHERE Priority = 'High'",
        "  AND (NOT Contact.Email LIKE '%example.com%')",
        '  AND CreatedDate = THIS_MONTH',
        `  AND OwnerId = ${ME}`,
      ].join('\n'),
    );
    expect(result.warnings.map((warning) => warning.code)).toEqual(['unmapped-column']);
  });

  it('orders a summary report by its groupings, and groups it with --aggregate', async () => {
    const summary = fixtureReport('Fx_Opp_Summary');
    expect((await convert(summary)).soql).toBe(
      [
        'SELECT Id, Name, Amount, StageName, CloseDate',
        'FROM Opportunity',
        'WHERE CloseDate >= 2026-01-01',
        '  AND CloseDate <= 2026-12-31',
        'ORDER BY StageName ASC, CloseDate DESC',
      ].join('\n'),
    );
    const grouped = await convert(summary, true);
    expect(grouped.soql).toBe(
      [
        'SELECT StageName, CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate), COUNT(Id) RecordCount, SUM(Amount) Amount_Sum, AVG(Amount) Amount_Average',
        'FROM Opportunity',
        'WHERE CloseDate >= 2026-01-01',
        '  AND CloseDate <= 2026-12-31',
        'GROUP BY StageName, CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate)',
        'ORDER BY StageName ASC, CALENDAR_YEAR(CloseDate) DESC, CALENDAR_MONTH(CloseDate) DESC',
      ].join('\n'),
    );
    expect(grouped.mode).toBe('aggregate');
  });

  it('groups a matrix report down then across, with a two-literal time frame', async () => {
    const result = await convert(fixtureReport('Fx_Opp_Matrix'), true);
    expect(result.soql).toBe(
      [
        'SELECT StageName, FISCAL_YEAR(CloseDate), FISCAL_QUARTER(CloseDate), COUNT(Id) RecordCount, SUM(Amount) Amount_Sum',
        'FROM Opportunity',
        'WHERE (CloseDate = LAST_YEAR OR CloseDate = THIS_YEAR)',
        'GROUP BY StageName, FISCAL_YEAR(CloseDate), FISCAL_QUARTER(CloseDate)',
        'ORDER BY StageName ASC, FISCAL_YEAR(CloseDate) ASC, FISCAL_QUARTER(CloseDate) ASC',
      ].join('\n'),
    );
  });

  it('without an org, writes unknown field types as text and leaves "My" scope out, saying so', async () => {
    const result = await reportToSoql(fixtureReport('Fx_Crt_Inner'), { resolver: projectSchemaResolver(PROJECT_DIR) });
    expect(result.soql).toContain("WHERE Amount >= '500'");
    expect(result.soql).not.toContain('OwnerId');
    expect(result.warnings.map((warning) => warning.code)).toEqual(['field-type', 'field-type', 'scope']);
    expect(result.warnings[2].message).toContain('pass --target-org');
  });
});

describe('reportToSoql: gaps', () => {
  it('leaves out bucket fields, row formulas and column-to-column filters, and lists them', async () => {
    const result = await convert(
      report({
        columns: [
          { field: 'OPPORTUNITY_NAME', aggregateTypes: [] },
          { field: 'BucketField_123', aggregateTypes: [] },
          { field: 'CDF1', aggregateTypes: [] },
        ],
        buckets: ['BucketField_123'],
        customDetailFormulas: ['CDF1'],
        aggregates: ['FORMULA1'],
        filter: { criteriaItems: [{ ...item('AMOUNT', 'greaterThan', 'EXP_AMOUNT'), columnToColumn: true }] },
      }),
    );
    expect(result.soql).toBe('SELECT Id, Name\nFROM Opportunity');
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      'bucket-field',
      'row-formula',
      'column-to-column',
      'summary-formula',
    ]);
  });

  it('drops only the gap from AND logic, but the whole WHERE from OR logic', async () => {
    const items = [
      item('AMOUNT', 'greaterThan', '5'),
      item('AMOUNT', 'within', '5'),
      item('STAGE_NAME', 'equals', 'Won'),
    ];
    const anded = await convert(report({ filter: { criteriaItems: items, booleanFilter: '1 AND (2 AND 3)' } }));
    expect(anded.soql).toBe("SELECT Id, Name\nFROM Opportunity\nWHERE Amount > 5\n  AND StageName = 'Won'");
    expect(anded.warnings.map((warning) => warning.code)).toEqual(['operator']);

    const ored = await convert(report({ filter: { criteriaItems: items, booleanFilter: '1 OR (2 AND 3)' } }));
    expect(ored.soql).toBe('SELECT Id, Name\nFROM Opportunity');
    expect(ored.warnings.map((warning) => warning.code)).toEqual(['operator', 'filter-logic']);
    expect(ored.warnings[1].message).toContain('uses condition 2');
  });

  it('reports logic it cannot read', async () => {
    const result = await convert(
      report({ filter: { criteriaItems: [item('AMOUNT', 'equals', '1')], booleanFilter: '1 XOR 2' } }),
    );
    expect(result.soql).toBe('SELECT Id, Name\nFROM Opportunity');
    expect(result.warnings[0].code).toBe('filter-logic');
  });

  it('lists scopes, params and hierarchy filters SOQL cannot express', async () => {
    const result = await convert(
      report({
        scope: 'team',
        params: [
          { name: 'open', value: 'someday' },
          { name: 'co', value: '1' },
        ],
        roleHierarchyFilter: 'CEO',
        historical: true,
        currency: 'EUR',
      }),
    );
    expect(result.soql).toBe('SELECT Id, Name\nFROM Opportunity');
    expect(result.warnings.map((warning) => warning.code)).toEqual([
      'scope',
      'other',
      'hierarchy-filter',
      'historical',
      'other',
    ]);
  });

  it('keeps at most two cross filters, and drops one whose condition cannot convert', async () => {
    const cross = (
      relatedTable: string,
      criteriaItems: ReportFilterItem[] = [],
    ): ReportDefinition['crossFilters'][number] => ({
      operation: 'with',
      primaryTableColumn: 'ACCOUNT_ID',
      relatedTable,
      relatedTableJoinColumn: 'Account',
      criteriaItems,
    });
    const result = await convert(
      report({
        reportType: 'AccountList',
        columns: [{ field: 'ACCOUNT.NAME', aggregateTypes: [] }],
        crossFilters: [cross('Opportunity', [item('Amount', 'within', '5')]), cross('Contact'), cross('Case')],
      }),
    );
    expect(result.soql).toBe('SELECT Id, Name\nFROM Account\nWHERE Id IN (SELECT AccountId FROM Contact)');
    expect(result.warnings.map((warning) => warning.code)).toEqual(['cross-filter', 'cross-filter']);
  });

  it('reports an unknown interval, and converts a custom range on a datetime by day', async () => {
    const unknown = await convert(
      report({ timeFrameFilter: { dateColumn: 'CLOSE_DATE', interval: 'INTERVAL_SOMEDAY' } }),
    );
    expect(unknown.warnings[0]).toMatchObject({ code: 'value', element: 'time frame (CLOSE_DATE)' });

    const range = await convert(
      report({ timeFrameFilter: { dateColumn: 'CREATED_DATE', interval: 'INTERVAL_CUSTOM', startDate: '1/2/2026' } }),
    );
    expect(range.soql).toBe('SELECT Id, Name\nFROM Opportunity\nWHERE DAY_ONLY(CreatedDate) >= 2026-01-02');
  });

  it('applies a row limit, and warns that it counts parents in a parent-child query', async () => {
    expect((await convert(report({ rowLimit: 25 }))).soql).toBe('SELECT Id, Name\nFROM Opportunity\nLIMIT 25');
    const nested = await convert({ ...fixtureReport('Fx_Crt_Outer'), rowLimit: 10 });
    expect(nested.soql.endsWith('LIMIT 10')).toBe(true);
    expect(nested.warnings.map((warning) => warning.code)).toEqual(['other']);
  });
});

describe('reportToSoql: errors', () => {
  it('refuses joined reports', async () => {
    await expect(convert(report({ format: 'MultiBlock' }))).rejects.toMatchObject({ name: 'JoinedReportUnsupported' });
  });

  it('refuses standard report types it has no map for', async () => {
    await expect(convert(report({ reportType: 'ActivityList' }))).rejects.toMatchObject({
      name: 'ReportTypeUnsupported',
    });
  });

  it('refuses a custom report type it cannot find or resolve', async () => {
    await expect(convert(report({ reportType: 'Nope__c' }))).rejects.toMatchObject({ name: 'ReportTypeNotFound' });
    // Invoices__r is a custom relationship: only the project's field metadata, or an org, knows it.
    await expect(
      reportToSoql(report({ reportType: 'Accounts_With_Invoices__c' }), { resolver: reportTypeOnly() }),
    ).rejects.toMatchObject({ name: 'ReportTypeUnresolved' });
  });

  it('falls back to the built-in standard relationships when nothing describes them', async () => {
    const result = await reportToSoql(fixtureReport('Fx_Crt_Outer'), { resolver: reportTypeOnly() });
    expect(result.soql).toBe('SELECT Id, Name, (SELECT LastName, Email FROM Contacts)\nFROM Account');
  });

  it('follows a custom lookup from the project, querying from the child', async () => {
    const result = await reportToSoql(
      report({
        reportType: 'Accounts_With_Invoices__c',
        columns: [
          { field: 'Account$Name', aggregateTypes: [] },
          { field: 'Account.Invoices__r$Total__c', aggregateTypes: [] },
        ],
        filter: { criteriaItems: [item('Account.Invoices__r$Total__c', 'greaterThan', '10')] },
      }),
      { resolver: projectSchemaResolver(PROJECT_DIR) },
    );
    expect(result.soql).toBe('SELECT Id, Account__r.Name, Total__c\nFROM Invoice__c\nWHERE Total__c > 10');
    expect(result.warnings).toEqual([]);
  });

  it('refuses --aggregate on a tabular report, and on one that needs child subqueries', async () => {
    await expect(convert(report({}), true)).rejects.toMatchObject({ name: 'AggregateUnsupported' });
    await expect(convert({ ...fixtureReport('Fx_Crt_ParentChild'), format: 'Summary' }, true)).rejects.toMatchObject({
      name: 'AggregateUnsupported',
    });
  });
});
