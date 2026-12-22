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

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { defaultGitRunner, executeGit } from '../../src/git/gitRunner.js';

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFile: vi.fn(actual.execFile) };
});

const PROTOCOL_ARGS = [
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.ssh.allow=always',
];

const TOKEN = 'glpat-SuperSecretToken123';

type ExecFileCallback = (error: { code?: number | string | null } | null, stdout: string, stderr: string) => void;

describe('executeGit', () => {
  it('invokes git with the protocol lockdown ahead of the caller args', async () => {
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      (args.at(-1) as ExecFileCallback)(null, 'ok\n', '');
    }) as never);

    await expect(executeGit(['status', '--porcelain'], { cwd: '/repo' })).resolves.toEqual({
      stdout: 'ok\n',
      stderr: '',
      exitCode: 0,
    });

    expect(execFile).toHaveBeenCalledWith(
      'git',
      [...PROTOCOL_ARGS, 'status', '--porcelain'],
      expect.objectContaining({
        cwd: '/repo',
        maxBuffer: 16 * 1024 * 1024,
        env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0' }),
      }),
      expect.any(Function),
    );
  });

  it('resolves a non-zero exit and keeps merge-file conflict stdout', async () => {
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      const error = Object.assign(new Error('Command failed: git merge-file'), { code: 1 });
      (args.at(-1) as ExecFileCallback)(error, '<<<<<<< target\nours\n', '');
    }) as never);

    await expect(executeGit(['merge-file', '-p', 'ours', 'base', 'theirs'])).resolves.toEqual({
      stdout: '<<<<<<< target\nours\n',
      stderr: '',
      exitCode: 1,
    });
  });

  it('rejects a failure to start git without the command line', async () => {
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      const error = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
      (args.at(-1) as ExecFileCallback)(error, '', '');
    }) as never);

    const error = await executeGit(['status']).then(
      () => new Error('expected a rejection'),
      (caught: unknown) => caught as Error,
    );
    expect(error.message).toBe('git failed to start');
    expect(error.message).not.toMatch(/Command failed/);
  });
});

describe('defaultGitRunner', () => {
  it('reports a failure with stderr, not the command line or a token in the environment', async () => {
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      const error = Object.assign(new Error(`Command failed: git ${TOKEN}`), { code: 128 });
      (args.at(-1) as ExecFileCallback)(error, '', 'fatal: Authentication failed');
    }) as never);

    const error = await defaultGitRunner(['ls-remote', 'https://example.com/group/project.git'], {
      env: { GIT_CONFIG_VALUE_0: TOKEN },
    }).then(
      () => new Error('expected a rejection'),
      (caught: unknown) => caught as Error,
    );

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('fatal: Authentication failed');
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toMatch(/^Command failed/);
  });

  it('preserves a real merge-file conflict, including its trailing newline', async () => {
    const { execFile: realExecFile } = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    vi.mocked(execFile).mockImplementation(realExecFile);

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'git-runner-'));
    try {
      const ours = path.join(directory, 'ours');
      const base = path.join(directory, 'base');
      const theirs = path.join(directory, 'theirs');
      await fs.writeFile(ours, 'left\n');
      await fs.writeFile(base, 'same\n');
      await fs.writeFile(theirs, 'right\n');

      const result = await executeGit([
        'merge-file',
        '-p',
        '-L',
        'target',
        '-L',
        'base',
        '-L',
        'source',
        ours,
        base,
        theirs,
      ]);

      expect(result.exitCode).toBeGreaterThan(0);
      expect(result.exitCode).toBeLessThanOrEqual(127);
      expect(result.stdout).toContain('<<<<<<< target');
      expect(result.stdout.endsWith('\n')).toBe(true);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });
});
