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

import type { ReportTypeDefinition } from './model.js';

/**
 * A field type, as `describeSObject` names it: `string`, `picklist`, `multipicklist`, `textarea`,
 * `boolean`, `int`, `double`, `currency`, `percent`, `date`, `datetime`, `time`, `id`, `reference`,
 * `email`, `phone`, `url`, `location` and so on.
 */
export type FieldType = string;

export type FieldInfo = {
  name: string;
  type: FieldType;
  /** For a lookup: the objects it can point to. */
  referenceTo?: string[];
  /** For a lookup: the relationship name to the parent, such as `Account` or `Parent__r`. */
  relationshipName?: string;
};

export type ChildRelationshipInfo = {
  /** Such as `Opportunities` or `Invoices__r`. */
  relationshipName: string;
  childSObject: string;
  /** The child's lookup field, such as `AccountId`. */
  field: string;
};

export type ObjectInfo = {
  name: string;
  /** Keyed by lower-cased field name. */
  fields: Map<string, FieldInfo>;
  childRelationships: ChildRelationshipInfo[];
  /** `true` when every field of the object is known (from an org's describe), not just some. */
  complete: boolean;
};

export type RunningUser = { id: string; username: string };

/** Where the conversion learns about objects, fields and custom report types. */
export type SchemaResolver = {
  describeObject(name: string): Promise<ObjectInfo | undefined>;
  reportType(name: string): Promise<ReportTypeDefinition | undefined>;
  /** The user whose ID stands in for "My" in a report's scope. */
  runningUser?(): Promise<RunningUser | undefined>;
};

/**
 * Combines resolvers. An object's fields and child relationships are merged across every resolver
 * that knows the object (the first to know a field wins), since a project usually holds only an
 * object's custom fields. A report type or running user comes from the first resolver that knows it.
 */
export function chainResolvers(...resolvers: Array<SchemaResolver | undefined>): SchemaResolver {
  const list = resolvers.filter((resolver): resolver is SchemaResolver => Boolean(resolver));
  const cache = new Map<string, Promise<ObjectInfo | undefined>>();
  return {
    describeObject(name: string): Promise<ObjectInfo | undefined> {
      const key = name.toLowerCase();
      let pending = cache.get(key);
      if (!pending) {
        pending = (async (): Promise<ObjectInfo | undefined> => {
          const infos = (await Promise.all(list.map((resolver) => resolver.describeObject(name)))).filter(
            (info): info is ObjectInfo => Boolean(info),
          );
          if (infos.length === 0) return undefined;
          const fields = new Map<string, FieldInfo>();
          const childRelationships: ChildRelationshipInfo[] = [];
          for (const info of infos) {
            for (const [fieldKey, field] of info.fields) if (!fields.has(fieldKey)) fields.set(fieldKey, field);
            for (const child of info.childRelationships) {
              if (
                !childRelationships.some(
                  (known) => known.relationshipName.toLowerCase() === child.relationshipName.toLowerCase(),
                )
              ) {
                childRelationships.push(child);
              }
            }
          }
          return { name: infos[0].name, fields, childRelationships, complete: infos.some((info) => info.complete) };
        })();
        cache.set(key, pending);
      }
      return pending;
    },
    async reportType(name: string): Promise<ReportTypeDefinition | undefined> {
      for (const resolver of list) {
        // eslint-disable-next-line no-await-in-loop -- the first resolver that knows it wins
        const found = await resolver.reportType(name);
        if (found) return found;
      }
      return undefined;
    },
    async runningUser(): Promise<RunningUser | undefined> {
      for (const resolver of list) {
        // eslint-disable-next-line no-await-in-loop -- the first resolver that knows it wins
        const found = await resolver.runningUser?.();
        if (found) return found;
      }
      return undefined;
    },
  };
}

const lookup = (name: string, referenceTo: string, relationshipName: string): FieldInfo => ({
  name,
  type: 'reference',
  referenceTo: [referenceTo],
  relationshipName,
});

// The standard relationships custom report types most often join through, for when neither the
// project nor an org can describe them.
const BUILT_IN: Record<string, { fields: FieldInfo[]; children: ChildRelationshipInfo[] }> = {
  Account: {
    fields: [lookup('ParentId', 'Account', 'Parent'), lookup('OwnerId', 'User', 'Owner')],
    children: [
      { relationshipName: 'Opportunities', childSObject: 'Opportunity', field: 'AccountId' },
      { relationshipName: 'Contacts', childSObject: 'Contact', field: 'AccountId' },
      { relationshipName: 'Cases', childSObject: 'Case', field: 'AccountId' },
      { relationshipName: 'ChildAccounts', childSObject: 'Account', field: 'ParentId' },
    ],
  },
  Contact: {
    fields: [lookup('AccountId', 'Account', 'Account'), lookup('OwnerId', 'User', 'Owner')],
    children: [
      { relationshipName: 'Cases', childSObject: 'Case', field: 'ContactId' },
      { relationshipName: 'OpportunityContactRoles', childSObject: 'OpportunityContactRole', field: 'ContactId' },
    ],
  },
  Opportunity: {
    fields: [lookup('AccountId', 'Account', 'Account'), lookup('OwnerId', 'User', 'Owner')],
    children: [
      { relationshipName: 'OpportunityLineItems', childSObject: 'OpportunityLineItem', field: 'OpportunityId' },
      { relationshipName: 'OpportunityContactRoles', childSObject: 'OpportunityContactRole', field: 'OpportunityId' },
    ],
  },
  Case: {
    fields: [
      lookup('AccountId', 'Account', 'Account'),
      lookup('ContactId', 'Contact', 'Contact'),
      lookup('ParentId', 'Case', 'Parent'),
    ],
    children: [{ relationshipName: 'Cases', childSObject: 'Case', field: 'ParentId' }],
  },
  OpportunityLineItem: { fields: [lookup('OpportunityId', 'Opportunity', 'Opportunity')], children: [] },
  OpportunityContactRole: {
    fields: [lookup('OpportunityId', 'Opportunity', 'Opportunity'), lookup('ContactId', 'Contact', 'Contact')],
    children: [],
  },
};

/** The standard relationships above, as the last resolver in every chain. */
export function builtInSchemaResolver(): SchemaResolver {
  return {
    describeObject(name: string): Promise<ObjectInfo | undefined> {
      const entry = Object.entries(BUILT_IN).find(([object]) => object.toLowerCase() === name.toLowerCase());
      if (!entry) return Promise.resolve(undefined);
      const [object, { fields, children }] = entry;
      return Promise.resolve({
        name: object,
        fields: new Map(fields.map((field) => [field.name.toLowerCase(), field])),
        childRelationships: children,
        complete: false,
      });
    },
    reportType: () => Promise.resolve(undefined),
  };
}
