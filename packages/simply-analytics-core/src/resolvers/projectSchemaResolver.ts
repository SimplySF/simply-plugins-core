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

import { readdir, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { readSfdxProject } from '@simplysf/simply-core';
import { parseMetadataXml, parseReportType } from '../parse.js';
import type { ReportTypeDefinition } from '../model.js';
import type { ChildRelationshipInfo, FieldInfo, ObjectInfo, SchemaResolver } from '../schema.js';

// CustomField <type> values, in describe's terms.
const FIELD_TYPES: Record<string, string> = {
  Text: 'string',
  AutoNumber: 'string',
  EncryptedText: 'string',
  TextArea: 'textarea',
  LongTextArea: 'textarea',
  Html: 'textarea',
  Picklist: 'picklist',
  MultiselectPicklist: 'multipicklist',
  Checkbox: 'boolean',
  Date: 'date',
  DateTime: 'datetime',
  Time: 'time',
  Number: 'double',
  Currency: 'currency',
  Percent: 'percent',
  Summary: 'double',
  Lookup: 'reference',
  MasterDetail: 'reference',
  MetadataRelationship: 'reference',
  Hierarchy: 'reference',
  ExternalLookup: 'reference',
  IndirectLookup: 'reference',
  Email: 'email',
  Phone: 'phone',
  Url: 'url',
  Location: 'location',
};

type ProjectIndex = {
  reportTypes: Map<string, string>;
  /** Object name (lower-cased) to its field-meta files. */
  fieldFiles: Map<string, { object: string; files: string[] }>;
};

async function walk(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && !entry.parentPath.includes('node_modules'))
      .map((entry) => join(entry.parentPath, entry.name));
  } catch {
    return [];
  }
}

async function buildIndex(projectDir: string): Promise<ProjectIndex> {
  const project = await readSfdxProject(projectDir);
  const dirs = project.packageDirectories.map((dir) => dir.path).filter((path): path is string => Boolean(path));
  const files = (await Promise.all(dirs.map((dir) => walk(resolve(projectDir, dir))))).flat();
  const reportTypes = new Map<string, string>();
  const fieldFiles = new Map<string, { object: string; files: string[] }>();
  for (const file of files) {
    const name = basename(file);
    if (name.endsWith('.reportType-meta.xml')) {
      reportTypes.set(name.slice(0, -'.reportType-meta.xml'.length).toLowerCase(), file);
    } else if (name.endsWith('.field-meta.xml') && basename(dirname(file)) === 'fields') {
      const object = basename(dirname(dirname(file)));
      const key = object.toLowerCase();
      const entry = fieldFiles.get(key) ?? { object, files: [] };
      entry.files.push(file);
      fieldFiles.set(key, entry);
    }
  }
  return { reportTypes, fieldFiles };
}

type ProjectField = FieldInfo & { childRelationshipName?: string };

async function readField(file: string): Promise<ProjectField | undefined> {
  try {
    const raw = parseMetadataXml(await readFile(file, 'utf8'), 'CustomField');
    const name = typeof raw.fullName === 'string' ? raw.fullName : basename(file, '.field-meta.xml');
    const metadataType = typeof raw.type === 'string' ? raw.type : '';
    const type = FIELD_TYPES[metadataType] ?? (metadataType ? metadataType.toLowerCase() : 'string');
    const referenceTo = typeof raw.referenceTo === 'string' ? [raw.referenceTo] : undefined;
    return {
      name,
      type,
      referenceTo,
      // A custom lookup's path to its parent is its name with __r; <relationshipName> names the
      // child relationship instead.
      relationshipName: type === 'reference' ? name.replace(/__c$/i, '__r') : undefined,
      childRelationshipName:
        type === 'reference' && typeof raw.relationshipName === 'string' ? raw.relationshipName : undefined,
    };
  } catch {
    return undefined;
  }
}

/**
 * A resolver backed by a Salesforce DX project's source: custom report types from
 * `reportTypes/*.reportType-meta.xml`, and the fields under `objects/<Object>/fields/`. A project
 * usually holds only custom fields, so its objects are never `complete`.
 */
export function projectSchemaResolver(projectDir: string): SchemaResolver {
  let index: Promise<ProjectIndex> | undefined;
  const getIndex = (): Promise<ProjectIndex> => (index ??= buildIndex(projectDir));
  let allFields: Promise<Map<string, ProjectField[]>> | undefined;

  const readAllFields = (): Promise<Map<string, ProjectField[]>> =>
    (allFields ??= (async (): Promise<Map<string, ProjectField[]>> => {
      const { fieldFiles } = await getIndex();
      const result = new Map<string, ProjectField[]>();
      for (const [key, { files }] of fieldFiles) {
        // eslint-disable-next-line no-await-in-loop -- a handful of small files per object
        const fields = (await Promise.all(files.map(readField))).filter((field): field is ProjectField =>
          Boolean(field),
        );
        result.set(key, fields);
      }
      return result;
    })());

  return {
    async describeObject(name: string): Promise<ObjectInfo | undefined> {
      const { fieldFiles } = await getIndex();
      const fieldsByObject = await readAllFields();
      const own = fieldsByObject.get(name.toLowerCase());
      const childRelationships: ChildRelationshipInfo[] = [];
      for (const [key, fields] of fieldsByObject) {
        for (const field of fields) {
          if (
            field.childRelationshipName &&
            field.referenceTo?.some((target) => target.toLowerCase() === name.toLowerCase())
          ) {
            childRelationships.push({
              relationshipName: field.name.endsWith('__c')
                ? `${field.childRelationshipName}__r`
                : field.childRelationshipName,
              childSObject: fieldFiles.get(key)?.object ?? key,
              field: field.name,
            });
          }
        }
      }
      if (!own && childRelationships.length === 0) return undefined;
      return {
        name: fieldFiles.get(name.toLowerCase())?.object ?? name,
        fields: new Map((own ?? []).map((field) => [field.name.toLowerCase(), field])),
        childRelationships,
        complete: false,
      };
    },
    async reportType(name: string): Promise<ReportTypeDefinition | undefined> {
      const { reportTypes } = await getIndex();
      const bare = name.replace(/__c$/i, '');
      const file = reportTypes.get(bare.toLowerCase());
      if (!file) return undefined;
      return parseReportType(await readFile(file, 'utf8'), bare);
    },
  };
}
