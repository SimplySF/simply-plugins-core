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

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runDeployStage } from '../../src/deploy/runDeployStage.js';
import { setErrorSource } from '../../src/errorSource.js';
import { logger } from '../../src/logger.js';

vi.mock('../../src/sfPlugins.js', () => ({ installDeploymentPlugins: vi.fn() }));
vi.mock('../../src/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), success: vi.fn(), raw: vi.fn(), debug: vi.fn() },
}));

describe('runDeployStage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('says where an external error came from in the failure banner, and rethrows it unchanged', async () => {
    const error = setErrorSource(new Error('install failed'), 'Salesforce package installation');

    await expect(runDeployStage('install-packaged', {}, () => Promise.reject(error))).rejects.toBe(error);

    expect(vi.mocked(logger.error).mock.calls).toEqual([
      [
        'This is probably not a problem with Simply CI/CD. The error below was reported by Salesforce package installation.',
      ],
      [expect.stringContaining('Failed stage')],
    ]);
    expect(logger.raw).toHaveBeenCalledWith('install failed');
  });

  it('adds nothing to an error of our own', async () => {
    await expect(
      runDeployStage('install-packaged', {}, () => Promise.reject(new Error('invalid deploy config'))),
    ).rejects.toThrow('invalid deploy config');

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
