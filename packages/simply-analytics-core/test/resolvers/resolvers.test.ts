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
import { orgSchemaResolver } from '../../src/resolvers/orgSchemaResolver.js';
import { projectSchemaResolver } from '../../src/resolvers/projectSchemaResolver.js';
import { builtInSchemaResolver, chainResolvers } from '../../src/schema.js';
import { fakeConnection, PROJECT_DIR } from '../fixtures.js';

describe('projectSchemaResolver', () => {
  const resolver = projectSchemaResolver(PROJECT_DIR);

  it('reads custom report types, with or without __c', async () => {
    await expect(resolver.reportType('Probe_Acct_Opps__c')).resolves.toMatchObject({
      name: 'Probe_Acct_Opps',
      baseObject: 'Account',
      join: {
        relationship: 'Opportunities',
        outerJoin: false,
        join: { relationship: 'OpportunityLineItems', outerJoin: true },
      },
    });
    await expect(resolver.reportType('Probe_Acct_Opps')).resolves.toBeDefined();
    await expect(resolver.reportType('Nope__c')).resolves.toBeUndefined();
  });

  it('describes custom fields, and the child relationship a custom lookup makes', async () => {
    const invoice = await resolver.describeObject('Invoice__c');
    expect(invoice?.complete).toBe(false);
    expect(invoice?.fields.get('total__c')).toMatchObject({ type: 'currency' });
    expect(invoice?.fields.get('account__c')).toMatchObject({
      type: 'reference',
      referenceTo: ['Account'],
      relationshipName: 'Account__r',
    });
    const account = await resolver.describeObject('Account');
    expect(account?.childRelationships).toContainEqual({
      relationshipName: 'Invoices__r',
      childSObject: 'Invoice__c',
      field: 'Account__c',
    });
    expect(account?.fields.get('probe_text__c')).toMatchObject({ type: 'string' });
  });
});

describe('orgSchemaResolver', () => {
  const connection = fakeConnection({
    username: 'admin@example.com',
    queries: [[/FROM User WHERE Username = 'admin@example.com'/, [{ Id: '005000000000001AAA' }]]],
    describe: {
      Account: {
        name: 'Account',
        fields: [{ name: 'OwnerId', type: 'reference', referenceTo: ['User'], relationshipName: 'Owner' }],
        childRelationships: [
          { relationshipName: 'Opportunities', childSObject: 'Opportunity', field: 'AccountId' },
          { relationshipName: null, childSObject: 'AccountHistory', field: 'AccountId' },
        ],
      },
    },
    metadata: { 'ReportType:Probe': { fullName: 'Probe', baseObject: 'Account' } },
  });
  const resolver = orgSchemaResolver(connection);

  it('describes objects, leaving out unnamed child relationships, and answers undefined for unknown ones', async () => {
    const account = await resolver.describeObject('account');
    expect(account?.fields.get('ownerid')).toMatchObject({ referenceTo: ['User'], relationshipName: 'Owner' });
    expect(account?.childRelationships).toEqual([
      { relationshipName: 'Opportunities', childSObject: 'Opportunity', field: 'AccountId' },
    ]);
    await expect(resolver.describeObject('Nope__c')).resolves.toBeUndefined();
  });

  it('reads report types, treating the empty answer as not found', async () => {
    await expect(resolver.reportType('Probe__c')).resolves.toMatchObject({ name: 'Probe', baseObject: 'Account' });
    await expect(resolver.reportType('Nope__c')).resolves.toBeUndefined();
  });

  it('finds the running user', async () => {
    await expect(resolver.runningUser?.()).resolves.toEqual({
      id: '005000000000001AAA',
      username: 'admin@example.com',
    });
  });
});

describe('chainResolvers', () => {
  it('merges fields and relationships, the first resolver winning', async () => {
    const first = {
      describeObject: (name: string) =>
        Promise.resolve(
          name === 'Account'
            ? {
                name,
                fields: new Map([['x__c', { name: 'X__c', type: 'string' }]]),
                childRelationships: [],
                complete: false,
              }
            : undefined,
        ),
      reportType: () => Promise.resolve(undefined),
    };
    const account = await chainResolvers(first, builtInSchemaResolver()).describeObject('Account');
    expect(account?.fields.has('x__c')).toBe(true);
    expect(account?.childRelationships.map((child) => child.relationshipName)).toContain('Opportunities');
  });
});
