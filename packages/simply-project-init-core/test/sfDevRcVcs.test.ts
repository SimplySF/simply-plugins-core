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
import { writeSfDevRcVcs } from '../src/sfDevRcVcs.js';

let dir: string;
const file = (): string => path.join(dir, '.sfdevrc.json');

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), 'sfdevrc-'));
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('writeSfDevRcVcs', () => {
  it('creates the file when there is none', async () => {
    const result = await writeSfDevRcVcs(dir, { provider: 'gitlab', host: 'gitlab.example.com', projectId: '42' });

    expect(result).toStrictEqual({ path: file(), created: true, removedLegacyProjectId: false });
    expect(JSON.parse(await fs.readFile(file(), 'utf8'))).toStrictEqual({
      vcs: { provider: 'gitlab', projectId: '42', host: 'gitlab.example.com' },
    });
  });

  it('keeps every other key, the indentation, and the line endings', async () => {
    await fs.writeFile(
      file(),
      '{\r\n\t"alm": { "provider": "jira", "projectKeys": ["ABC"] },\r\n\t"vcs": { "provider": "gitlab", "projectId": "GITLAB_PROJECT_ID", "host": "old.example.com" }\r\n}\r\n',
    );

    await writeSfDevRcVcs(dir, { provider: 'gitlab', projectId: '42' });

    const written = await fs.readFile(file(), 'utf8');
    expect(written.split('\r\n')[1]).toBe('\t"alm": {');
    expect(JSON.parse(written)).toStrictEqual({
      alm: { provider: 'jira', projectKeys: ['ABC'] },
      // No host given means gitlab.com, so a template's host is dropped rather than kept by mistake.
      vcs: { provider: 'gitlab', projectId: '42' },
    });
  });

  it('removes a legacy gitlabProjectId, so the new project starts without a deprecation warning', async () => {
    await fs.writeFile(file(), JSON.stringify({ gitlabProjectId: 'GITLAB_PROJECT_ID', other: true }, null, 2));

    const result = await writeSfDevRcVcs(dir, { provider: 'gitlab', projectId: '42' });

    expect(result.removedLegacyProjectId).toBe(true);
    expect(JSON.parse(await fs.readFile(file(), 'utf8'))).toStrictEqual({
      other: true,
      vcs: { provider: 'gitlab', projectId: '42' },
    });
  });

  it('refuses a file that is not a JSON object', async () => {
    await fs.writeFile(file(), '[1, 2]');

    await expect(writeSfDevRcVcs(dir, { provider: 'gitlab', projectId: '42' })).rejects.toThrow('is not a JSON object');
  });
});
