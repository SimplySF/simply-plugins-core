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
import {
  buildTechnicalDesignDocumentHtml,
  type TechnicalDesignDocumentData,
} from '../src/technicalDesignDocumentTemplate.js';

const emptyData: TechnicalDesignDocumentData = {
  apexClasses: [],
  apexTriggers: [],
  approvalProcesses: [],
  auraComponents: [],
  customApplications: [],
  customLabels: [],
  customMetadata: [],
  customMetadataTypes: [],
  customObjects: [],
  customSettings: [],
  dashboards: [],
  digitalExperienceBundles: [],
  emailTemplates: [],
  experienceBundles: [],
  flexipages: [],
  flows: [],
  groups: [],
  lightningComponents: [],
  permissionSets: [],
  permissionSetGroups: [],
  platformEvents: [],
  queues: [],
  reports: [],
  sharingRules: [],
  standardObjects: [],
  staticResources: [],
  visualforcePages: [],
};

describe('buildTechnicalDesignDocumentHtml', () => {
  it('renders "None" sections throughout for an empty project', () => {
    const html = buildTechnicalDesignDocumentHtml(emptyData);

    expect(html).toContain('<h2>Objects</h2>');
    expect(html).toContain('<h1 class="auto-cursor-target">Security Model</h1>');
    expect(html.match(/<p>None<\/p>/g)?.length).toBeGreaterThan(0);
  });

  it('renders a custom object with its record types, fields, and validation rules', () => {
    const html = buildTechnicalDesignDocumentHtml({
      ...emptyData,
      customObjects: [
        {
          name: 'Invoice__c',
          label: 'Invoice',
          miniDescription: 'Billing record',
          recordTypes: [{ fullName: 'Standard', label: 'Standard', active: 'true' }],
          customFields: [{ fullName: 'Amount__c', label: 'Amount', type: 'Currency', required: 'true' }],
          validationRules: [{ fullName: 'Amount_Positive', active: 'true', description: 'Must be positive' }],
        },
      ],
    });

    expect(html).toContain('Invoice');
    expect(html).toContain('Amount__c');
    expect(html).toContain('Amount_Positive');
    expect(html).toContain('TRUE');
  });

  it('renders a custom template against the same loud helper', () => {
    const html = buildTechnicalDesignDocumentHtml(
      { ...emptyData, groups: [{ label: 'Support', apiName: 'Support_Group', doesIncludeBosses: 'true' }] },
      '{{#each groups}}{{loud this.label}}{{/each}}',
    );

    expect(html).toBe('SUPPORT');
  });

  it.each([
    ['line feeds', 'First\n\nSecond', 'First<br /><br />Second'],
    ['Windows line endings', 'First\r\nSecond', 'First<br />Second'],
    ['encoded carriage returns', 'First&#xD;\nSecond', 'First<br />Second'],
    ['markup, which stays escaped', '<b>A</b> & B\nC', '&lt;b&gt;A&lt;/b&gt; &amp; B<br />C'],
    ['a single line', 'First', 'First'],
    ['no description', undefined, ''],
  ])('keeps the line breaks of a field description: %s', (_, miniDescription, expected) => {
    const objects = [{ name: 'Invoice__c', customFields: [{ fullName: 'Amount__c', miniDescription }] }];
    for (const key of ['standardObjects', 'customObjects', 'customSettings', 'platformEvents'] as const) {
      const html = buildTechnicalDesignDocumentHtml({ ...emptyData, [key]: objects });
      const row = html.slice(html.indexOf('<td>Amount__c</td>'));
      expect(row.slice(0, row.indexOf('</tr>'))).toContain(`<td>${expected}</td>`);
    }
  });

  it('keeps line breaks in the descriptions of other components', () => {
    const html = buildTechnicalDesignDocumentHtml({
      ...emptyData,
      flows: [{ name: 'Bill', description: 'First\nSecond' }],
    });
    expect(html).toContain('<td>First<br />Second</td>');
  });

  it('offers lineBreaks to custom templates', () => {
    const html = buildTechnicalDesignDocumentHtml(
      { ...emptyData, flows: [{ name: 'Bill', description: 'First\nSecond' }, { name: 'Pay' }] },
      '{{#each flows}}[{{lineBreaks description}}]{{/each}}',
    );
    expect(html).toBe('[First<br />Second][]');
  });
});
