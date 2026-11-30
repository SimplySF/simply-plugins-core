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

import { execa } from 'execa';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getCommitStories, getTagAtHead, NOT_AVAILABLE } from '../../src/notify/getCommitStories.js';

vi.mock('execa');
vi.mock('../../src/sfConfig.js', () => ({
  getAlmProjectKeys: (key?: string): string[] => (key ? [key] : ['ABC']),
}));
vi.mock('../../src/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

type GitResponses = { tagAtHead?: string; describe?: string | Error; log?: string; fetch?: Error };

/** Routes each mocked `git` call to a canned response, so tests read as "this is what git says". */
function mockGit(responses: GitResponses): void {
  vi.mocked(execa).mockImplementation((async (_file: string, args: string[]) => {
    const [command] = args;
    if (command === 'fetch') {
      if (responses.fetch) throw responses.fetch;
      return { stdout: '' };
    }
    if (command === 'tag') return { stdout: responses.tagAtHead ?? '' };
    if (command === 'describe') {
      if (responses.describe instanceof Error) throw responses.describe;
      return { stdout: responses.describe ?? '' };
    }
    if (command === 'log') return { stdout: responses.log ?? '' };
    throw new Error(`unexpected git ${command}`);
  }) as never);
}

const gitCalls = (command: string): string[][] =>
  vi
    .mocked(execa)
    .mock.calls.map(([, args]) => args as string[])
    .filter((args) => args[0] === command);

const LOG = 'aaa1111 ABC-1 first change\nbbb2222 ABC-2 second change\nccc3333 ABC-1 follow-up';

describe('getCommitStories', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses the given versions without consulting git tags', async () => {
    mockGit({ log: LOG });

    const result = await getCommitStories('v1.0.0.1', 'v1.0.0.2', 'ABC', {
      almBaseUrl: 'https://jira.example.com/browse',
    });

    expect(gitCalls('tag')).toEqual([]);
    expect(gitCalls('describe')).toEqual([]);
    expect(gitCalls('log')).toEqual([['log', '--pretty=oneline', 'v1.0.0.1...v1.0.0.2']]);
    expect(result.stories).toContain('ABC-1');
    expect(result.stories).toContain('ABC-2');
    expect(result.storiesWithUrl).toContain('https://jira.example.com/browse/ABC-1');
    expect(result).toMatchObject({ previousVersion: 'v1.0.0.1', targetVersion: 'v1.0.0.2' });
  });

  it('resolves both versions from git tags when they are N/A', async () => {
    mockGit({ tagAtHead: 'v2.130.0.48\n', describe: 'v2.130.0.47\n', log: LOG });

    const result = await getCommitStories('N/A', 'N/A', 'ABC');

    expect(gitCalls('describe')).toEqual([['describe', '--tags', '--abbrev=0', 'v2.130.0.48^']]);
    expect(gitCalls('log')).toEqual([['log', '--pretty=oneline', 'v2.130.0.47...v2.130.0.48']]);
    expect(result).toMatchObject({ previousVersion: 'v2.130.0.47', targetVersion: 'v2.130.0.48' });
    expect(result.stories).toContain('ABC-1');
  });

  it('falls back to HEAD when no tag points at HEAD', async () => {
    mockGit({ describe: 'v2.130.0.47', log: LOG });

    const result = await getCommitStories(undefined, undefined, 'ABC');

    expect(gitCalls('describe')).toEqual([['describe', '--tags', '--abbrev=0', 'HEAD^']]);
    expect(gitCalls('log')).toEqual([['log', '--pretty=oneline', 'v2.130.0.47...HEAD']]);
    expect(result).toMatchObject({ previousVersion: 'v2.130.0.47', targetVersion: 'HEAD' });
  });

  it('only resolves the missing side', async () => {
    mockGit({ describe: 'v1.0.0.4', log: LOG });

    const result = await getCommitStories('N/A', 'v1.0.0.5', 'ABC');

    expect(gitCalls('tag')).toEqual([]);
    expect(gitCalls('describe')).toEqual([['describe', '--tags', '--abbrev=0', 'v1.0.0.5^']]);
    expect(result).toMatchObject({ previousVersion: 'v1.0.0.4', targetVersion: 'v1.0.0.5' });
  });

  it('returns N/A when there is no earlier tag', async () => {
    mockGit({ tagAtHead: 'v1.0.0.1', describe: new Error('fatal: No names found') });

    const result = await getCommitStories('N/A', 'N/A', 'ABC');

    expect(result).toEqual(NOT_AVAILABLE);
    expect(gitCalls('log')).toEqual([]);
  });

  it('returns N/A when both versions are the same', async () => {
    mockGit({ log: LOG });

    expect(await getCommitStories('v1.0.0.1', 'v1.0.0.1', 'ABC')).toEqual(NOT_AVAILABLE);
    expect(gitCalls('log')).toEqual([]);
  });

  it('still reads the log when the clone is already complete and --unshallow is rejected', async () => {
    mockGit({ fetch: new Error('fatal: --unshallow on a complete repository does not make sense'), log: LOG });

    const result = await getCommitStories('v1.0.0.1', 'v1.0.0.2', 'ABC');

    expect(result.stories).toContain('ABC-1');
  });
});

describe('getTagAtHead', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the whole first tag, not its first character', async () => {
    mockGit({ tagAtHead: 'v2.130.0.48\r\nv2.130.0.48-rc\r\n' });

    expect(await getTagAtHead()).toBe('v2.130.0.48');
  });

  it('returns undefined for an untagged HEAD', async () => {
    mockGit({ tagAtHead: '' });

    expect(await getTagAtHead()).toBeUndefined();
  });
});
