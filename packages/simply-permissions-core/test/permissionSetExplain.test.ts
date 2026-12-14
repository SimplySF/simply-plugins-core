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

/* eslint-disable camelcase -- Salesforce API names (Widget__c, etc.) as override keys */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ComponentSet } from '@salesforce/source-deploy-retrieve';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getGitFileStatus } from '../src/gitFileStatus.js';
import {
  checkPermissionSets,
  compilePermissionSet,
  explainPermissionSets,
  findUntrackedSources,
  generatePermissionSets,
  type PermissionSetBuildConfig,
  type PermissionSetExplanation,
  type PermissionSetSpec,
  type PermissionSetType,
  scanPermissionSetSource,
} from '../src/index.js';
import { writeFixtureProject } from './helpers/fixtureProject.js';

const OBJECT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata">
    <sharingModel>ReadWrite</sharingModel>
</CustomObject>
`;

const TYPES: PermissionSetType[] = ['read-only', 'view-all', 'modify-all'];

let root: string;
let source: string;
let objects: string;

/** Adds `Account.object-meta.xml` next to the fixture's standalone `Account.Rating__c`, as `sf project retrieve start` would. */
function retrieveAccountObject(): string {
  const file = path.join(objects, 'Account', 'Account.object-meta.xml');
  fs.writeFileSync(file, OBJECT_XML);
  return file;
}

/** Runs git in `root`. */
function git(...args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' });
}

async function explainOne(
  type: PermissionSetType,
  config?: PermissionSetBuildConfig,
  configFile?: string,
): Promise<PermissionSetExplanation> {
  const [explanation] = await explainPermissionSets([
    { type, name: 'PS', includeRecordTypes: false, directory: source, output: root, config, configFile },
  ]);
  return explanation;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'permission-set-explain-'));
  source = path.join(root, 'force-app');
  objects = path.join(source, 'main', 'default', 'objects');
  writeFixtureProject(source);
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('scanPermissionSetSource sources', () => {
  it('records the file behind each object and permissionable field, and the fields it omits', async () => {
    const scan = await scanPermissionSetSource(source);

    expect(scan.sources?.objects.Widget__c).toMatch(
      /\/main\/default\/objects\/Widget__c\/Widget__c\.object-meta\.xml$/,
    );
    expect(scan.sources?.fields['Widget__c.Color__c']).toMatch(/\/Widget__c\/fields\/Color__c\.field-meta\.xml$/);
    expect(scan.sources?.fields['Account.Rating__c']).toMatch(/\/Account\/fields\/Rating__c\.field-meta\.xml$/);
    expect(scan.sources?.objects.Account).toBeUndefined();
    expect(scan.omittedFields?.map(({ field, reason }) => ({ field, reason }))).toStrictEqual(
      expect.arrayContaining([
        { field: 'Widget__c.Serial__c', reason: 'required' },
        { field: 'Widget__c.Account__c', reason: 'master-detail' },
      ]),
    );
    expect(scan.omittedFields).toHaveLength(2);
  });

  it('shows paths inside the current directory relative to it, with / separators', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(root);

    const scan = await scanPermissionSetSource(source);

    expect(scan.sources?.objects.Widget__c).toBe('force-app/main/default/objects/Widget__c/Widget__c.object-meta.xml');
  });
});

describe('explainPermissionSets', () => {
  it('explains a standard object with only fields as per-field access with no object permission', async () => {
    const { objects: decisions } = await explainOne('read-only');

    expect(decisions.map(({ object }) => object)).toStrictEqual(['Account', 'Widget__c']);
    expect(decisions[0]).toMatchObject({
      object: 'Account',
      fieldAccess: 'field-permissions',
      fieldPermissionCount: 1,
      reason: 'no-object-metadata',
      objectFile: undefined,
      objectPermission: undefined,
    });
    expect(decisions[0].fieldFiles.map((file) => path.basename(file.path))).toStrictEqual(['Rating__c.field-meta.xml']);
    expect(decisions[1]).toMatchObject({
      object: 'Widget__c',
      fieldAccess: 'view-all-fields',
      fieldPermissionCount: 0,
      reason: 'baseline',
      // Under View All Fields, field files decide nothing.
      fieldFiles: [],
    });
    expect(decisions[1].objectFile?.path).toMatch(/Widget__c\.object-meta\.xml$/);
  });

  // The reported incident: a retrieved standard object file flips the object's access.
  it.each([
    ['read-only', 'view-all-fields', 0, { allowRead: true, allowEdit: false, modifyAllRecords: false }],
    ['modify-all', 'field-permissions', 1, { allowEdit: true, allowDelete: true, modifyAllRecords: true }],
  ] as const)(
    '%s: a retrieved Account.object-meta.xml gives Account %s from its baseline, naming the file',
    async (type, fieldAccess, fieldPermissionCount, grants) => {
      retrieveAccountObject();

      const [account] = (await explainOne(type)).objects;

      expect(account).toMatchObject({ object: 'Account', fieldAccess, fieldPermissionCount, reason: 'baseline' });
      expect(account.objectPermission).toMatchObject(grants);
      expect(account.objectFile?.path).toMatch(/\/Account\/Account\.object-meta\.xml$/);
    },
  );

  it('attributes viewAllFields set by the overrides to config-override, in both directions', async () => {
    const config: PermissionSetBuildConfig = {
      objectPermissions: { Widget__c: { viewAllFields: false }, Account: { viewAllFields: true } },
      hasActivationRequired: false,
    };

    const { objects: decisions, configFile } = await explainOne('read-only', config, 'overrides.json');

    expect(configFile).toBe('overrides.json');
    expect(decisions).toMatchObject([
      { object: 'Account', fieldAccess: 'view-all-fields', reason: 'config-override', fieldFiles: [] },
      { object: 'Widget__c', fieldAccess: 'field-permissions', fieldPermissionCount: 1, reason: 'config-override' },
    ]);
  });

  it('counts fields the overrides name under View All Fields', async () => {
    const config: PermissionSetBuildConfig = {
      fieldPermissions: { 'Widget__c.Color__c': { readable: true } },
      hasActivationRequired: false,
    };

    const { objects: decisions, fieldPermissionCount } = await explainOne('read-only', config);

    expect(decisions.find(({ object }) => object === 'Widget__c')).toMatchObject({
      fieldAccess: 'view-all-fields',
      fieldPermissionCount: 1,
      fieldFiles: [],
    });
    expect(fieldPermissionCount).toBe(2);
  });

  it('attributes an object only the overrides name to config-only, with no files', async () => {
    const config: PermissionSetBuildConfig = {
      objectPermissions: { Contact: { allowRead: true } },
      fieldPermissions: { 'Lead.Email': { readable: true } },
      hasActivationRequired: false,
    };

    const { objects: decisions } = await explainOne('read-only', config);

    expect(decisions.find(({ object }) => object === 'Contact')).toMatchObject({
      fieldAccess: 'none',
      reason: 'config-only',
      objectFile: undefined,
      fieldFiles: [],
    });
    expect(decisions.find(({ object }) => object === 'Lead')).toMatchObject({
      fieldAccess: 'field-permissions',
      reason: 'config-only',
      fieldFiles: [],
    });
  });

  it.each(TYPES)('%s: agrees with what compilePermissionSet generates, with and without overrides', async (type) => {
    retrieveAccountObject();
    const scan = await scanPermissionSetSource(source);
    const configs: Array<PermissionSetBuildConfig | undefined> = [
      undefined,
      {
        objectPermissions: { Widget__c: { viewAllFields: type === 'modify-all' }, Contact: { allowRead: true } },
        fieldPermissions: { 'Contact.Email': { readable: true } },
        hasActivationRequired: false,
      },
    ];

    for (const config of configs) {
      const generated = compilePermissionSet(scan, { type, name: 'PS', includeRecordTypes: false, config });
      // eslint-disable-next-line no-await-in-loop -- two cases, in order
      const { objects: decisions } = await explainOne(type, config);

      expect(decisions.map((decision) => decision.objectPermission).filter(Boolean)).toStrictEqual(
        generated.objectPermissions,
      );
      expect(decisions.reduce((sum, decision) => sum + decision.fieldPermissionCount, 0)).toBe(
        generated.fieldPermissions.length,
      );
    }
  });

  it('writes nothing and scans each distinct directory once', async () => {
    const fromSource = vi.spyOn(ComponentSet, 'fromSource');
    const output = path.join(root, 'out');
    const seen: string[] = [];

    const explanations = await explainPermissionSets(
      [
        { type: 'read-only', name: 'Reader', includeRecordTypes: false, directory: source, output },
        { type: 'modify-all', name: 'Admin', includeRecordTypes: false, directory: `${source}${path.sep}`, output },
      ],
      (name) => seen.push(name),
    );

    expect(explanations.map(({ name, type }) => ({ name, type }))).toStrictEqual([
      { name: 'Reader', type: 'read-only' },
      { name: 'Admin', type: 'modify-all' },
    ]);
    expect(seen).toStrictEqual(['Reader', 'Admin']);
    expect(fromSource).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(output)).toBe(false);
  });
});

describe('git status and findUntrackedSources', () => {
  beforeEach(() => {
    git('init', '-q');
    git('add', '.');
  });

  it('reports a git-ignored retrieved object file and an untracked field, but not tracked files', async () => {
    fs.writeFileSync(path.join(root, '.gitignore'), 'force-app/main/default/objects/Account/Account.object-meta.xml\n');
    retrieveAccountObject();
    const fields = path.join(objects, 'Widget__c', 'fields');
    fs.writeFileSync(
      path.join(fields, 'Size__c.field-meta.xml'),
      fs.readFileSync(path.join(fields, 'Color__c.field-meta.xml'), 'utf8').replaceAll('Color', 'Size'),
    );

    const explanation = await explainOne('modify-all');

    expect(explanation.objects[0].objectFile?.git).toBe('ignored');
    expect(explanation.objects[1].objectFile?.git).toBe('tracked');
    expect(
      findUntrackedSources(explanation).map(({ permissionSet, object, path: file, git: status }) => ({
        permissionSet,
        object,
        file: path.basename(file),
        status,
      })),
    ).toStrictEqual([
      { permissionSet: 'PS', object: 'Account', file: 'Account.object-meta.xml', status: 'ignored' },
      { permissionSet: 'PS', object: 'Widget__c', file: 'Size__c.field-meta.xml', status: 'untracked' },
    ]);
  });

  it('does not report an untracked field under View All Fields, where it changes nothing', async () => {
    const fields = path.join(objects, 'Widget__c', 'fields');
    fs.writeFileSync(
      path.join(fields, 'Size__c.field-meta.xml'),
      fs.readFileSync(path.join(fields, 'Color__c.field-meta.xml'), 'utf8').replaceAll('Color', 'Size'),
    );

    expect(findUntrackedSources(await explainOne('read-only'))).toStrictEqual([]);
  });

  it('reports everything as unknown, and nothing as untracked, outside a git repository', async () => {
    fs.rmSync(path.join(root, '.git'), { recursive: true, force: true });

    const explanation = await explainOne('read-only');

    expect(explanation.objects.flatMap(({ objectFile, fieldFiles }) => [objectFile, ...fieldFiles])).not.toContainEqual(
      expect.objectContaining({ git: expect.not.stringMatching(/^unknown$/) as unknown }),
    );
    expect(findUntrackedSources(explanation)).toStrictEqual([]);
  });

  it('getGitFileStatus never throws for a directory that does not exist', async () => {
    const status = await getGitFileStatus(path.join(root, 'missing'));
    expect(status(path.join(root, 'missing', 'x'))).toBe('unknown');
  });
});

describe('onExplanation', () => {
  const spec = (): PermissionSetSpec => ({
    type: 'read-only',
    name: 'PS',
    includeRecordTypes: false,
    directory: source,
    output: path.join(root, 'out'),
  });

  it('is called once per permission set by generate and check, which return what they did before', async () => {
    const generated: PermissionSetExplanation[] = [];
    const checked: PermissionSetExplanation[] = [];

    const generateResults = await generatePermissionSets([spec()], undefined, (e) => generated.push(e));
    const checkResults = await checkPermissionSets([spec()], undefined, (e) => checked.push(e));

    expect(generateResults).toStrictEqual(await generatePermissionSets([spec()]));
    expect(checkResults.map(({ status }) => status)).toStrictEqual(['up-to-date']);
    expect(generated).toHaveLength(1);
    // An explanation carries the same output path and counts generate reports.
    expect(generated[0]).toMatchObject(generateResults[0]);
    expect(checked).toStrictEqual(generated);
  });
});
