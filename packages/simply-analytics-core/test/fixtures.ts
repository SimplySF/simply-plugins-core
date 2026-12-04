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

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connection } from '@salesforce/core';
import { parseReport } from '../src/parse.js';
import type { ReportDefinition } from '../src/model.js';
import type { FieldInfo, ObjectInfo, SchemaResolver } from '../src/schema.js';
import { projectSchemaResolver } from '../src/resolvers/projectSchemaResolver.js';
import { chainResolvers } from '../src/schema.js';

/** The fixture SFDX project: reports and custom report types retrieved from a scratch org. */
export const PROJECT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project');
const REPORTS_DIR = path.join(PROJECT_DIR, 'force-app', 'main', 'default', 'reports', 'SimplyProbe');

export const reportXml = (name: string): string =>
  readFileSync(path.join(REPORTS_DIR, `${name}.report-meta.xml`), 'utf8');
export const fixtureReport = (name: string): ReportDefinition => parseReport(reportXml(name));

const field = (name: string, type: string, referenceTo?: string, relationshipName?: string): FieldInfo => ({
  name,
  type,
  referenceTo: referenceTo ? [referenceTo] : undefined,
  relationshipName,
});

const object = (
  name: string,
  fields: FieldInfo[],
  childRelationships: ObjectInfo['childRelationships'] = [],
): ObjectInfo => ({
  name,
  fields: new Map(fields.map((entry) => [entry.name.toLowerCase(), entry])),
  childRelationships,
  complete: true,
});

const standardFields = (): FieldInfo[] => [
  field('Id', 'id'),
  field('Name', 'string'),
  field('CreatedDate', 'datetime'),
  field('OwnerId', 'reference', 'User', 'Owner'),
];

/** The slice of an org's describe the fixture reports need, as an org resolver would give it. */
export const ORG_OBJECTS: Record<string, ObjectInfo> = {
  Opportunity: object(
    'Opportunity',
    [
      ...standardFields(),
      field('Amount', 'currency'),
      field('CloseDate', 'date'),
      field('StageName', 'picklist'),
      field('IsClosed', 'boolean'),
      field('AccountId', 'reference', 'Account', 'Account'),
      field('Probe_Text__c', 'string'),
    ],
    [{ relationshipName: 'OpportunityLineItems', childSObject: 'OpportunityLineItem', field: 'OpportunityId' }],
  ),
  Account: object(
    'Account',
    [...standardFields(), field('Industry', 'picklist'), field('Probe_Text__c', 'string')],
    [
      { relationshipName: 'Opportunities', childSObject: 'Opportunity', field: 'AccountId' },
      { relationshipName: 'Contacts', childSObject: 'Contact', field: 'AccountId' },
    ],
  ),
  Contact: object('Contact', [
    ...standardFields(),
    field('LastName', 'string'),
    field('Email', 'email'),
    field('AccountId', 'reference', 'Account', 'Account'),
  ]),
  OpportunityLineItem: object('OpportunityLineItem', [
    field('Id', 'id'),
    field('Quantity', 'double'),
    field('OpportunityId', 'reference', 'Opportunity', 'Opportunity'),
  ]),
  User: object('User', [field('Id', 'id'), field('Email', 'email')]),
  Case: object('Case', [...standardFields(), field('AccountId', 'reference', 'Account', 'Account')]),
};

export const RUNNING_USER = { id: '005000000000001AAA', username: 'admin@example.com' };

/** A resolver standing in for an org, chained with the fixture project for custom report types. */
export function orgLikeResolver(objects: Record<string, ObjectInfo> = ORG_OBJECTS): SchemaResolver {
  const org: SchemaResolver = {
    describeObject: (name) =>
      Promise.resolve(Object.values(objects).find((info) => info.name.toLowerCase() === name.toLowerCase())),
    reportType: () => Promise.resolve(undefined),
    runningUser: () => Promise.resolve(RUNNING_USER),
  };
  return chainResolvers(org, projectSchemaResolver(PROJECT_DIR));
}

/** A fake connection: `query` answers by matching the SOQL, `metadata.read` by type and name. */
export function fakeConnection(options: {
  queries?: Array<[RegExp, unknown[]]>;
  metadata?: Record<string, unknown>;
  describe?: Record<string, unknown>;
  username?: string;
}): Connection {
  return {
    getUsername: () => options.username,
    query: (soql: string) => {
      const match = options.queries?.find(([pattern]) => pattern.test(soql));
      const records = match?.[1] ?? [];
      return Promise.resolve({ records, totalSize: records.length, done: true });
    },
    describe: (name: string) => {
      // describeSObject ignores case, as the org does.
      const result = Object.entries(options.describe ?? {}).find(
        ([key]) => key.toLowerCase() === name.toLowerCase(),
      )?.[1];
      return result ? Promise.resolve(result) : Promise.reject(new Error(`sObject type '${name}' is not supported.`));
    },
    metadata: {
      read: (type: string, fullName: string) =>
        Promise.resolve(options.metadata?.[`${type}:${fullName}`] ?? { fullName: '', name: '', reportType: '' }),
    },
  } as unknown as Connection;
}
