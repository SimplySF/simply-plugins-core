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

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaultGitRunner, executeGit, GitError, type GitOptions } from '../../src/git/gitRunner.js';

const TOKEN = 'glpat-SuperSecretToken123';
const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];

async function rejection(promise: Promise<unknown>): Promise<Error & { code?: string }> {
  return promise.then(
    () => new Error('expected a rejection'),
    (caught: unknown) => caught as Error,
  );
}

/** Real git throughout: what is under test is how git behaves with our arguments and environment. */
describe('git runner', () => {
  let directory: string;
  let repo: string;
  let options: GitOptions;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'git-runner-'));
    repo = path.join(directory, 'repo');
    options = { cwd: repo };
    await defaultGitRunner(['init', '-q', '-b', 'main', repo]);
    await fs.writeFile(path.join(repo, 'file.txt'), 'content\n');
    await defaultGitRunner(['add', '.'], options);
    await defaultGitRunner([...IDENTITY, 'commit', '-q', '-m', 'first'], options);
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });

  describe('executeGit', () => {
    it('resolves a non-zero exit', async () => {
      await expect(executeGit(['rev-parse', '--verify', '-q', 'missing'], options)).resolves.toStrictEqual({
        stdout: '',
        stderr: '',
        all: '',
        exitCode: 1,
      });
    });

    it('keeps the conflicted text and trailing newline of git merge-file', async () => {
      const files = await Promise.all(
        ['left', 'same', 'right'].map(async (name) => {
          const file = path.join(directory, name);
          await fs.writeFile(file, `${name}\n`);
          return file;
        }),
      );

      const { stdout, exitCode } = await executeGit(['merge-file', '-p', '-L', 'target', ...files]);

      expect(exitCode).toBe(1);
      expect(stdout).toMatch(/^<{7} target\nleft\n[^]*right\n>{7} .*\n$/);
    });

    it('returns hook output from both streams in the order it was printed', async () => {
      const hook = '#!/bin/sh\necho one\nsleep 0.2\necho two >&2\nsleep 0.2\necho three\nexit 1\n';
      await fs.writeFile(path.join(repo, '.git/hooks/pre-commit'), hook, { mode: 0o755 });

      const { all, exitCode } = await executeGit([...IDENTITY, 'commit', '--allow-empty', '-m', 'x'], options);

      expect(exitCode).toBe(1);
      expect(all).toBe('one\ntwo\nthree\n');
    });

    it('says so when git cannot be started, and keeps the code', async () => {
      const error = await rejection(executeGit(['clone', TOKEN], { cwd: path.join(directory, 'missing') }));
      expect(error.message).toBe('git failed to start (ENOENT).');
      expect(error.code).toBe('ENOENT');
      expect(error).not.toBeInstanceOf(GitError);
    });

    it('says so when the output is over the limit', async () => {
      const big = path.join(repo, 'big.txt');
      await fs.writeFile(big, Buffer.alloc(101 * 1024 * 1024, 'a'));
      const id = await defaultGitRunner(['hash-object', '-w', big], options);

      await expect(executeGit(['cat-file', 'blob', id], options)).rejects.toThrow(
        'git cat-file printed more than 100 MB, so it was stopped.',
      );
    });
  });

  describe('defaultGitRunner', () => {
    it('trims stdout unless told not to', async () => {
      await expect(defaultGitRunner(['show', 'HEAD:file.txt'], options)).resolves.toBe('content');
      await expect(defaultGitRunner(['show', 'HEAD:file.txt'], { ...options, trim: false })).resolves.toBe('content\n');
    });

    it("throws git's own message, without the command line or a token in it", async () => {
      const url = `https://oauth2:${TOKEN}@127.0.0.1:1/x.git`;
      const error = await rejection(defaultGitRunner(['ls-remote', url], { env: { SECRET: TOKEN } }));

      expect(error).toBeInstanceOf(GitError);
      expect(error).toMatchObject({ name: 'GitError', exitCode: 128 });
      expect(error.message).toMatch(/^fatal: /);
      expect(error.message).not.toContain(TOKEN);
    });

    it('uses stdout when git explains the failure there', async () => {
      await expect(defaultGitRunner([...IDENTITY, 'commit', '-m', 'x'], options)).rejects.toThrow('nothing to commit');
    });

    it('names the subcommand when git prints nothing', async () => {
      await expect(defaultGitRunner(['rev-parse', '--verify', '-q', 'missing'], options)).rejects.toThrow(
        'git rev-parse failed (exit 1).',
      );
    });

    it('clones, fetches and pushes a local remote, unless its URL is untrusted', async () => {
      const bare = path.join(directory, 'bare.git');
      await defaultGitRunner(['clone', '-q', '--bare', repo, bare]);
      await defaultGitRunner(['remote', 'add', 'origin', pathToFileURL(bare).href], options);

      await defaultGitRunner(['push', '-q', 'origin', 'HEAD:refs/heads/other'], options);
      await defaultGitRunner(['fetch', '-q', 'origin'], options);
      await expect(defaultGitRunner(['branch', '-r', '--list', '*/other'], options)).resolves.toBe('origin/other');

      await expect(defaultGitRunner(['fetch', 'origin'], { ...options, untrustedUrl: true })).rejects.toThrow(
        "transport 'file' not allowed",
      );
    });
  });
});
