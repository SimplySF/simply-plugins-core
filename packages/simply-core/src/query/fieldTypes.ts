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

import type { DescribeSObjectResult } from '@jsforce/jsforce-node';
import type { Connection } from '@salesforce/core';

/** A field found by its path, such as `Owner.Name`. */
export type ResolvedField = {
  /** The path as Salesforce spells it. */
  path: string[];
  /** The describe type, such as `boolean`. */
  type: string;
};

/** Describe results by connection, then by lowercase object name. */
const describeCache = new WeakMap<Connection, Map<string, Promise<DescribeSObjectResult>>>();

/**
 * Describe an object, once per connection.
 *
 * @param connection - The org connection.
 * @param sobject - The object's API name.
 * @returns The describe result.
 */
function describeObject(connection: Connection, sobject: string): Promise<DescribeSObjectResult> {
  let byName = describeCache.get(connection);
  if (!byName) {
    byName = new Map();
    describeCache.set(connection, byName);
  }

  const key = sobject.toLowerCase();
  let described = byName.get(key);
  if (!described) {
    described = connection.describe(sobject);
    byName.set(key, described);
    // A failure isn't kept, so a later query can try again.
    described.catch(() => byName.delete(key));
  }
  return described;
}

/**
 * Look up a field by its path from an object, following parent relationships.
 *
 * @param connection - The org connection.
 * @param sobject - The object the path starts at.
 * @param path - The path, such as `['Owner', 'Name']`, in any case.
 * @returns The field, or `undefined` if the path doesn't lead to one.
 */
export async function resolveField(
  connection: Connection,
  sobject: string,
  path: readonly string[],
): Promise<ResolvedField | undefined> {
  const { fields } = await describeObject(connection, sobject);
  const name = path[0].toLowerCase();

  if (path.length === 1) {
    const field = fields.find((candidate) => candidate.name.toLowerCase() === name);
    return field && { path: [field.name], type: field.type };
  }

  const lookup = fields.find((candidate) => candidate.relationshipName?.toLowerCase() === name);
  if (!lookup?.relationshipName || !lookup.referenceTo?.length) {
    return undefined;
  }
  // SOQL reads a lookup to several objects, such as Owner, through the fields of the Name object.
  const parent = lookup.referenceTo.length === 1 ? lookup.referenceTo[0] : 'Name';
  const field = await resolveField(connection, parent, path.slice(1));
  return field && { path: [lookup.relationshipName, ...field.path], type: field.type };
}
