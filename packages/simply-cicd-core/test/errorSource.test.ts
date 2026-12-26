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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultGitRunner } from '@simplysf/simply-core';
import {
  describeErrorSource,
  getErrorSource,
  logErrorSource,
  setErrorSource,
  withErrorSource,
} from '../src/errorSource.js';
import { logger } from '../src/logger.js';

async function rejection(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: Error) => error,
  );
}

const throwing = (error: unknown) => async (): Promise<never> => {
  throw error;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('withErrorSource', () => {
  it("returns the action's value", async () => {
    expect(await withErrorSource('Salesforce', async () => 42)).toBe(42);
  });

  it('rethrows the same error, unchanged, and records its source', async () => {
    const error = Object.assign(new Error('boom'), { name: 'PackageInstallError' });
    const keys = Reflect.ownKeys(error);

    expect(await rejection(withErrorSource('Salesforce packaging', throwing(error)))).toBe(error);
    expect(getErrorSource(error)).toBe('Salesforce packaging');
    expect(Reflect.ownKeys(error)).toEqual(keys);
    expect(error.message).toBe('boom');
  });

  it('keeps the innermost source', async () => {
    const error = new Error('boom');
    await rejection(withErrorSource('outer', () => withErrorSource('inner', throwing(error))));
    expect(getErrorSource(error)).toBe('inner');
  });

  it.each([new TypeError('x'), new ReferenceError('x'), new RangeError('x'), new SyntaxError('x')])(
    'does not record %s, which is likely our own bug',
    async (error) => {
      await rejection(withErrorSource('Salesforce', throwing(error)));
      expect(getErrorSource(error)).toBeUndefined();
    },
  );

  it('does not record a missing local file', async () => {
    const error = Object.assign(new Error('no such file'), { code: 'ENOENT' });
    await rejection(withErrorSource('Salesforce authentication', throwing(error)));
    expect(getErrorSource(error)).toBeUndefined();
  });

  it('does not record the names in ownErrors', async () => {
    const error = Object.assign(new Error('bad id'), { name: 'InvalidPackage2IdError' });
    await rejection(withErrorSource('Salesforce', throwing(error), { ownErrors: ['InvalidPackage2IdError'] }));
    expect(getErrorSource(error)).toBeUndefined();
  });

  it('records a fetch that never connected, although it is a TypeError', async () => {
    const error = new TypeError('fetch failed');
    await rejection(withErrorSource('the Teams webhook', throwing(error)));
    expect(getErrorSource(error)).toBe('the Teams webhook');
  });

  it('rethrows a thrown value that is not an error', async () => {
    await expect(withErrorSource('Salesforce', throwing('boom'))).rejects.toBe('boom');
  });
});

describe('getErrorSource', () => {
  it.each([
    ['MALFORMED_QUERY', "unexpected token: 'FORM'"],
    ['FIELD_CUSTOM_VALIDATION_EXCEPTION', 'Close date is required'],
    ['INVALID_SESSION_ID', 'Session expired or invalid'],
  ])('recognizes the Salesforce API error %s', (errorCode, message) => {
    expect(getErrorSource(Object.assign(new Error(message), { name: errorCode, errorCode }))).toBe(
      'the Salesforce API',
    );
  });

  it('names only the program that failed, never its arguments', async () => {
    const error = await rejection(defaultGitRunner(['clone', 'https://ci:s3cret@localhost:1/x.git', '/dev/null/x']));
    expect(getErrorSource(error)).toBe('git');
    expect(describeErrorSource(error)).not.toContain('s3cret');
  });

  it('says nothing about a program that is not installed', async () => {
    expect(getErrorSource(await rejection(execa('no-such-program-here')))).toBeUndefined();
  });

  it.each([
    ['aer --version', "'aer' is not recognized", undefined],
    ['./tools/aer.exe --version', "'.\\tools\\aer.exe' is not recognized", undefined],
    ['npm run build', "'tsc' is not recognized", 'npm'],
  ])('tells a program Windows could not find from one that ran: "%s", %s', async (command, reason, source) => {
    const stderr = `${reason} as an internal or external command,\r\noperable program or batch file.`;
    const failure = (): Error => Object.assign(new Error('x'), { command, exitCode: 1, shortMessage: 'x', stderr });

    expect(getErrorSource(failure())).toBe(source);
    const recorded = await rejection(withErrorSource('npm', throwing(failure())));
    expect(getErrorSource(recorded)).toBe(source);
  });

  it.each([
    ['sf plugins install x', 'the Salesforce CLI'],
    ['/usr/local/bin/npm install', 'npm'],
    ['C:\\tools\\aer.exe --version', 'aer'],
  ])('reads the program from "%s"', (command, source) => {
    expect(getErrorSource(Object.assign(new Error('x'), { command, shortMessage: 'x' }))).toBe(source);
  });

  it('recognizes GitLab and GitHub API errors', () => {
    expect(getErrorSource(Object.assign(new Error('403'), { name: 'AuthError', exitCode: 3 }))).toBe('the GitLab API');
    expect(getErrorSource(new Error('GitHub API error: 404 Not Found - '))).toBe('the GitHub API');
  });

  it("follows an error's cause", () => {
    const cause = setErrorSource(new Error('limit'), 'Salesforce');
    expect(getErrorSource(new Error('wrapped', { cause: new Error('again', { cause }) }))).toBe('Salesforce');
  });

  it('stops at a circular cause', () => {
    const error = new Error('loop');
    error.cause = error;
    expect(getErrorSource(error)).toBeUndefined();
  });

  it.each([new Error('ours'), 'text', undefined, null, { errorCode: 'X' }])('knows nothing about %s', (error) => {
    expect(getErrorSource(error)).toBeUndefined();
  });
});

describe('logErrorSource', () => {
  it('logs the line for a known source', () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    logErrorSource(setErrorSource(new Error('x'), 'the Salesforce deployment'));
    expect(log.mock.calls).toEqual([
      ['This is probably not a problem with Simply CI/CD. The error below was reported by the Salesforce deployment.'],
    ]);
  });

  it('logs nothing for an unknown one', () => {
    const log = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
    logErrorSource(new Error('ours'));
    expect(log).not.toHaveBeenCalled();
  });
});
