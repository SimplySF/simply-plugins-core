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

import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Connection, SfProject } from '@salesforce/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerUnlockedPackage } from '../src/unlockedPackageRegister.js';

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('@salesforce/packaging', () => ({ Package: { create } }));

const PACKAGE_ID = '0Ho000000000001AAA';
const connection = {} as Connection;

let dir: string;
let refreshSync: ReturnType<typeof vi.fn>;
let project: SfProject;

const projectFile = (): string => path.join(dir, 'sfdx-project.json');
const readProject = async (): Promise<string> => fs.readFile(projectFile(), 'utf8');

/** Writes the project file exactly as given, so indentation and line endings are under the test's control. */
async function writeProject(text: string): Promise<void> {
  await fs.writeFile(projectFile(), text, 'utf8');
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'register-unlocked-'));
  refreshSync = vi.fn();
  project = { getPath: () => dir, getSfProjectJson: () => ({ refreshSync }) } as unknown as SfProject;
  // Package.create rewrites the whole file its own way, and appends a duplicate directory entry.
  create.mockImplementation(async () => {
    const json = JSON.parse(await readProject()) as { packageDirectories: object[] };
    json.packageDirectories.push({ path: 'duplicate', package: 'from-package-create' });
    await fs.writeFile(projectFile(), JSON.stringify(json), 'utf8');
    return { Id: PACKAGE_ID };
  });
});

afterEach(async () => {
  vi.clearAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('registerUnlockedPackage', () => {
  it('adds only the alias when the directory already names the package, keeping the file as it was', async () => {
    const original = [
      '{',
      '    "packageDirectories": [',
      '        { "path": "sfdx-source/mypf", "package": "billing-app", "versionNumber": "1.0.0.NEXT", "default": true }',
      '    ],',
      '    "sourceApiVersion": "62.0"',
      '}',
      '',
    ].join('\r\n');
    await writeProject(original);

    const result = await registerUnlockedPackage({
      connection,
      project,
      name: 'billing-app',
      path: 'sfdx-source/mypf',
      description: 'Billing (MYPF)',
      errorNotificationUsername: 'releases@example.com',
    });

    expect(result).toStrictEqual({ packageId: PACKAGE_ID, alias: 'billing-app', packageDirectoryUpdate: 'none' });
    const written = await readProject();
    expect(written).not.toContain('duplicate');
    expect(written.split('\r\n')[1]).toBe('    "packageDirectories": [');
    expect(written.endsWith('}\r\n')).toBe(true);
    expect(JSON.parse(written)).toMatchObject({
      packageDirectories: [{ path: 'sfdx-source/mypf', package: 'billing-app', versionNumber: '1.0.0.NEXT' }],
      packageAliases: { 'billing-app': PACKAGE_ID },
    });
    expect(create).toHaveBeenCalledWith(connection, project, {
      name: 'billing-app',
      description: 'Billing (MYPF)',
      noNamespace: false,
      orgDependent: false,
      packageType: 'Unlocked',
      errorNotificationUsername: 'releases@example.com',
      path: 'sfdx-source/mypf',
    });
    expect(refreshSync).toHaveBeenCalled();
  });

  it('fills in the package fields when the directory does not name one yet, keeping its own', async () => {
    await writeProject(
      JSON.stringify(
        { packageDirectories: [{ path: 'sfdx-source/mypf', default: true, versionNumber: '2.0.0.NEXT' }] },
        null,
        2,
      ) + '\n',
    );

    const result = await registerUnlockedPackage({
      connection,
      project,
      name: 'billing-app',
      path: 'sfdx-source/mypf',
    });

    expect(result.packageDirectoryUpdate).toBe('filled-in');
    expect(JSON.parse(await readProject())).toMatchObject({
      packageDirectories: [
        { path: 'sfdx-source/mypf', package: 'billing-app', versionName: 'ver 0.1', versionNumber: '2.0.0.NEXT' },
      ],
    });
  });

  it('adds a directory entry when there is none, not stealing the default from another', async () => {
    await writeProject(JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }] }, null, 2) + '\n');

    const result = await registerUnlockedPackage({
      connection,
      project,
      name: 'billing-app',
      path: 'sfdx-source\\mypf\\',
    });

    expect(result.packageDirectoryUpdate).toBe('added');
    const json = JSON.parse(await readProject()) as { packageDirectories: unknown[] };
    expect(json.packageDirectories).toHaveLength(2);
    expect(json.packageDirectories[1]).toStrictEqual({
      path: 'sfdx-source/mypf',
      default: false,
      package: 'billing-app',
      versionName: 'ver 0.1',
      versionNumber: '0.1.0.NEXT',
    });
  });

  it('refuses a directory that belongs to another package, before creating anything', async () => {
    await writeProject(JSON.stringify({ packageDirectories: [{ path: 'sfdx-source/mypf', package: 'other-app' }] }));

    await expect(
      registerUnlockedPackage({ connection, project, name: 'billing-app', path: 'sfdx-source/mypf' }),
    ).rejects.toThrow('already belongs to the package "other-app"');
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses a name that already has an alias, before creating anything', async () => {
    await writeProject(
      JSON.stringify({
        packageDirectories: [{ path: 'sfdx-source/mypf', package: 'billing-app' }],
        packageAliases: { 'billing-app': '0Ho000000000777AAA' },
      }),
    );

    await expect(
      registerUnlockedPackage({ connection, project, name: 'billing-app', path: 'sfdx-source/mypf' }),
    ).rejects.toThrow('looks registered already');
    expect(create).not.toHaveBeenCalled();
  });

  it('leaves the file untouched when the Dev Hub refuses the package', async () => {
    const original = JSON.stringify({ packageDirectories: [{ path: 'sfdx-source/mypf' }] }, null, 2) + '\n';
    await writeProject(original);
    create.mockRejectedValueOnce(new Error('Duplicate name'));

    await expect(
      registerUnlockedPackage({ connection, project, name: 'billing-app', path: 'sfdx-source/mypf' }),
    ).rejects.toThrow('Duplicate name');
    expect(await readProject()).toBe(original);
  });
});
