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

import type { Connection } from '@salesforce/core';
import { reportTypeFromMetadata } from '../parse.js';
import type { ReportTypeDefinition } from '../model.js';
import type { ObjectInfo, RunningUser, SchemaResolver } from '../schema.js';

const escapeSoql = (value: string): string => value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

/**
 * A resolver backed by an org: `describeSObject` for objects, `readMetadata('ReportType', …)` for
 * custom report types, and the connection's user as the running user. Results are cached for the
 * resolver's lifetime.
 */
export function orgSchemaResolver(connection: Connection): SchemaResolver {
  const objects = new Map<string, Promise<ObjectInfo | undefined>>();
  let user: Promise<RunningUser | undefined> | undefined;

  return {
    describeObject(name: string): Promise<ObjectInfo | undefined> {
      const key = name.toLowerCase();
      let pending = objects.get(key);
      if (!pending) {
        pending = connection
          .describe(name)
          .then((result): ObjectInfo => ({
            name: result.name,
            fields: new Map(
              result.fields.map((field) => [
                field.name.toLowerCase(),
                {
                  name: field.name,
                  type: field.type,
                  referenceTo: field.referenceTo ?? undefined,
                  relationshipName: field.relationshipName ?? undefined,
                },
              ]),
            ),
            childRelationships: (result.childRelationships ?? [])
              .filter((child) => Boolean(child.relationshipName))
              .map((child) => ({
                relationshipName: child.relationshipName as string,
                childSObject: child.childSObject,
                field: child.field,
              })),
            complete: true,
          }))
          .catch(() => undefined);
        objects.set(key, pending);
      }
      return pending;
    },
    async reportType(name: string): Promise<ReportTypeDefinition | undefined> {
      const bare = name.replace(/__c$/i, '');
      const raw = (await connection.metadata.read('ReportType', bare)) as unknown as
        Record<string, unknown> | undefined;
      // readMetadata answers an unknown name with an empty record rather than an error.
      if (!raw || typeof raw.baseObject !== 'string' || raw.baseObject === '') return undefined;
      return reportTypeFromMetadata(raw, bare);
    },
    runningUser(): Promise<RunningUser | undefined> {
      user ??= (async (): Promise<RunningUser | undefined> => {
        const username = connection.getUsername();
        if (!username) return undefined;
        const result = await connection.query<{ Id: string }>(
          `SELECT Id FROM User WHERE Username = '${escapeSoql(username)}' LIMIT 1`,
        );
        const id = result.records[0]?.Id;
        return id ? { id, username } : undefined;
      })();
      return user;
    },
  };
}
