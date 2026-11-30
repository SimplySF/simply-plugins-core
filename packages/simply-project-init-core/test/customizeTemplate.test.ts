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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { customizeTemplate } from '../src/customizeTemplate.js';

let dir: string;

const read = (relative: string): Promise<string> => fs.readFile(path.join(dir, relative), 'utf8');
const exists = async (relative: string): Promise<boolean> =>
  fs.access(path.join(dir, relative)).then(
    () => true,
    () => false,
  );

async function write(relative: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(path.join(dir, relative)), { recursive: true });
  await fs.writeFile(path.join(dir, relative), content, 'utf8');
}

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'customize-'));
  await write('sfdx-source/ref2gp/main/default/classes/Foo.cls', 'public class Foo {}');
  await write('config/ref2gp-enterprise-project-scratch-def.json', '{ "orgName": "reference-2gp-app" }\r\n');
  await write('sfdx-project.json', '{\r\n  "packageDirectories": [{ "path": "sfdx-source/ref2gp" }]\r\n}\r\n');
  await write('README.md', '# SFDX Package Project Template\nline two\nline three\n');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('customizeTemplate', () => {
  it('renames, then replaces in the renamed files, then transforms', async () => {
    const result = await customizeTemplate(dir, {
      renames: [
        { from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' },
        {
          from: 'config/ref2gp-enterprise-project-scratch-def.json',
          to: 'config/mypf-enterprise-project-scratch-def.json',
        },
      ],
      replacements: [
        { path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' },
        {
          path: 'config/mypf-enterprise-project-scratch-def.json',
          search: 'reference-2gp-app',
          replace: 'billing-app',
        },
      ],
      transforms: [{ path: 'README.md', transform: (content) => content.split('\n').slice(0, 1).join('\n') + '\n' }],
    });

    expect(await exists('sfdx-source/mypf/main/default/classes/Foo.cls')).toBe(true);
    expect(await exists('sfdx-source/ref2gp')).toBe(false);
    expect(await read('sfdx-project.json')).toBe(
      '{\r\n  "packageDirectories": [{ "path": "sfdx-source/mypf" }]\r\n}\r\n',
    );
    expect(await read('config/mypf-enterprise-project-scratch-def.json')).toBe('{ "orgName": "billing-app" }\r\n');
    expect(await read('README.md')).toBe('# SFDX Package Project Template\n');
    expect(result).toMatchObject({
      renamed: [{ from: 'sfdx-source/ref2gp' }, { from: 'config/ref2gp-enterprise-project-scratch-def.json' }],
      replaced: [
        { path: 'sfdx-project.json', occurrences: 1 },
        { path: 'config/mypf-enterprise-project-scratch-def.json', occurrences: 1 },
      ],
      transformed: ['README.md'],
      skipped: [],
    });
  });

  it('replaces literally, so regular-expression characters in the search mean themselves', async () => {
    await write('notes.txt', 'cost: $5.00 (approx.) and $5x00');

    await customizeTemplate(dir, { replacements: [{ path: 'notes.txt', search: '$5.00', replace: '£4' }] });

    expect(await read('notes.txt')).toBe('cost: £4 (approx.) and $5x00');
  });

  it('reports rules that found nothing to do, instead of failing', async () => {
    const result = await customizeTemplate(dir, {
      renames: [
        { from: 'missing', to: 'elsewhere' },
        { from: 'README.md', to: 'sfdx-project.json' },
      ],
      replacements: [
        { path: 'missing.json', search: 'a', replace: 'b' },
        { path: 'README.md', search: 'not there', replace: 'x' },
      ],
      transforms: [{ path: 'README.md', transform: (content) => content }],
    });

    expect(result.skipped).toStrictEqual([
      { kind: 'rename', path: 'missing', reason: 'missing' },
      { kind: 'rename', path: 'sfdx-project.json', reason: 'destination exists' },
      { kind: 'replacement', path: 'missing.json', reason: 'missing' },
      { kind: 'replacement', path: 'README.md', reason: 'not found in file' },
      { kind: 'transform', path: 'README.md', reason: 'unchanged' },
    ]);
    // A rename onto an existing file never overwrites it.
    expect(await read('sfdx-project.json')).toContain('packageDirectories');
  });

  it.each([['../outside'], ['sfdx-source/../../outside'], [path.resolve('/etc/passwd')]])(
    'refuses %s before changing anything',
    async (escape) => {
      await expect(
        customizeTemplate(dir, {
          renames: [{ from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' }],
          replacements: [{ path: escape, search: 'a', replace: 'b' }],
        }),
      ).rejects.toThrow(/outside the project|must be relative/);
      expect(await exists('sfdx-source/ref2gp')).toBe(true);
    },
  );

  it('refuses an empty search string', async () => {
    await expect(
      customizeTemplate(dir, { replacements: [{ path: 'README.md', search: '', replace: 'x' }] }),
    ).rejects.toThrow('empty search string');
  });
});
