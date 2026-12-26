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

import { describe, expect, it } from 'vitest';
import {
  cloneProject,
  commitAndPush,
  defaultGitRunner,
  gitAuthEnv,
  redactToken,
  type GitCredential,
  type GitRunner,
} from '../src/git.js';

const TOKEN = 'glpat-SuperSecretToken123';
const credential: GitCredential = { username: 'oauth2', token: TOKEN };

type Call = { args: string[]; cwd?: string; env?: Record<string, string> };

/** Records every call and answers from `responses` by subcommand. */
function recordingRunner(responses: Record<string, string | Error> = {}): { git: GitRunner; calls: Call[] } {
  const calls: Call[] = [];
  const git: GitRunner = async (args, options) => {
    calls.push({ args, cwd: options?.cwd, env: options?.env });
    const response = responses[args[0] ?? ''];
    if (response instanceof Error) throw response;
    return response ?? '';
  };
  return { git, calls };
}

describe('gitAuthEnv', () => {
  it('sends username:token as Basic auth through GIT_CONFIG_* variables', () => {
    const env = gitAuthEnv(credential);
    expect(env).toStrictEqual({
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.extraHeader',
      GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${TOKEN}`).toString('base64')}`,
    });
  });

  it('uses whatever username the host gives it, e.g. GitHub’s x-access-token', () => {
    const header = gitAuthEnv({ username: 'x-access-token', token: TOKEN }).GIT_CONFIG_VALUE_0;
    expect(Buffer.from(header.replace('Authorization: Basic ', ''), 'base64').toString()).toBe(
      `x-access-token:${TOKEN}`,
    );
  });
});

describe('redactToken', () => {
  it('removes the token and its Basic-auth form', () => {
    const basic = gitAuthEnv(credential).GIT_CONFIG_VALUE_0;
    expect(redactToken(`failed with ${TOKEN} and ${basic}`, credential)).toBe('failed with *** and ***');
  });
});

describe('cloneProject', () => {
  it('clones over HTTPS with the token in the environment and never in an argument', async () => {
    const { git, calls } = recordingRunner();

    await cloneProject({ repoUrl: 'https://gitlab.example.com/a/b.git', targetDir: '/work/b', credential, git });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toStrictEqual(['clone', '--', 'https://gitlab.example.com/a/b.git', '/work/b']);
    expect(calls[0]?.env).toStrictEqual(gitAuthEnv(credential));
    expect(JSON.stringify(calls[0]?.args)).not.toContain(TOKEN);
  });

  it('redacts the token from a failure, whatever the runner put in its message', async () => {
    const { git } = recordingRunner({ clone: new Error(`fatal: auth failed for oauth2:${TOKEN}`) });

    const error = await cloneProject({ repoUrl: 'https://x/a.git', targetDir: '/w', credential, git }).then(
      () => new Error('expected a rejection'),
      (caught: unknown) => caught as Error,
    );

    expect(error.message).toBe('fatal: auth failed for oauth2:***');
  });
});

describe('commitAndPush', () => {
  it('commits everything and pushes HEAD, authenticating only the push', async () => {
    const { git, calls } = recordingRunner({ status: ' M sfdx-project.json', 'rev-parse': 'abc123' });

    const result = await commitAndPush({ projectDir: '/work/b', message: 'chore: set up', credential, git });

    expect(result).toStrictEqual({ committed: true, sha: 'abc123' });
    expect(calls.map((call) => call.args)).toStrictEqual([
      ['add', '--all'],
      ['status', '--porcelain'],
      ['commit', '-m', 'chore: set up'],
      ['rev-parse', 'HEAD'],
      ['push', 'origin', 'HEAD'],
    ]);
    expect(calls.every((call) => call.cwd === '/work/b')).toBe(true);
    expect(calls.filter((call) => call.env !== undefined).map((call) => call.args[0])).toStrictEqual(['push']);
    expect(JSON.stringify(calls.map((call) => call.args))).not.toContain(TOKEN);
  });

  it('neither commits nor pushes when there is nothing to commit', async () => {
    const { git, calls } = recordingRunner({ status: '' });

    await expect(commitAndPush({ projectDir: '/w', message: 'm', credential, git })).resolves.toStrictEqual({
      committed: false,
    });
    expect(calls.map((call) => call.args[0])).toStrictEqual(['add', 'status']);
  });
});

describe('defaultGitRunner', () => {
  it('reports a failure with git’s own stderr, not the command line or the credential', async () => {
    const error = await defaultGitRunner(['ls-remote', 'https://127.0.0.1:1/no/such.git'], {
      env: gitAuthEnv(credential),
    }).then(
      () => new Error('expected a rejection'),
      (caught: unknown) => caught as Error,
    );

    expect(error).toBeInstanceOf(Error);
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toContain(gitAuthEnv(credential).GIT_CONFIG_VALUE_0);
    expect(error.message).not.toMatch(/^Command failed/);
  });

  it('refuses a clone URL that names a local path', async () => {
    await expect(defaultGitRunner(['ls-remote', process.cwd()])).rejects.toThrow("transport 'file' not allowed");
  });

  it('returns trimmed stdout', async () => {
    await expect(defaultGitRunner(['--version'])).resolves.toMatch(/^git version \S+$/);
  });
});
