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
import os from 'node:os';
import path from 'node:path';
import type { PackageToInstall } from '@simplysf/simply-package-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloneRepo } from '../../src/git.js';
import { logger } from '../../src/logger.js';
import { executeStageScript, loadAndValidateDeployConfig } from '../../src/deploy/deployCommon.js';
import { PostInstallScripts, type PostInstallConfig } from '../../src/deploy/postInstall.js';

vi.mock('../../src/git.js', () => ({ cloneRepo: vi.fn() }));
vi.mock('../../src/sfPlugins.js', () => ({ installDeploymentPlugins: vi.fn() }));
vi.mock('../../src/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), raw: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/deploy/deployCommon.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/deploy/deployCommon.js')>()),
  executeStageScript: vi.fn(),
  loadAndValidateDeployConfig: vi.fn(),
}));

const core = { name: 'core', slug: 'org/core', postInstall: true };
const billing = { name: 'billing', slug: 'org/billing', postInstall: true };

describe('PostInstallScripts', () => {
  let cwd: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'post-install-'));
    vi.spyOn(process, 'cwd').mockReturnValue(cwd);
    vi.mocked(loadAndValidateDeployConfig).mockResolvedValue({ deployments: [core, billing] });
    vi.mocked(executeStageScript).mockReset();
    vi.mocked(cloneRepo).mockImplementation(async ({ name }) => {
      await addScript(path.join(cwd, name));
      return path.join(cwd, name);
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(cwd, { recursive: true, force: true });
  });

  async function addScript(repoDir: string): Promise<void> {
    await fs.mkdir(path.join(repoDir, 'bin'), { recursive: true });
    await fs.writeFile(path.join(repoDir, 'bin', 'postInstall.sh'), '');
  }

  function load(overrides: Partial<PostInstallConfig> = {}): Promise<PostInstallScripts> {
    return PostInstallScripts.load({
      alias: 'my-org',
      deployConfigFile: 'config/deploy.json',
      deployRulesFile: 'config/deploy-rules.json',
      ciJobToken: 'token',
      vcsProvider: 'gitlab',
      ...overrides,
    });
  }

  function pkg(name: string, Status: PackageToInstall['Status'] = ''): PackageToInstall {
    return { PackageName: name, Status, SubscriberPackageVersionId: `04t-${name}` } as PackageToInstall;
  }

  /** Runs both hooks as the install would, with every package that isn't skipped installing. */
  async function install(scripts: PostInstallScripts, packages: PackageToInstall[]): Promise<void> {
    await scripts.hooks.beforeInstalls?.(packages);
    for (const packageToInstall of packages) {
      // eslint-disable-next-line no-await-in-loop
      await scripts.hooks.afterPackage?.(packageToInstall);
    }
  }

  const scriptsRun = (): string[] => vi.mocked(executeStageScript).mock.calls.map(([{ name }]) => name);

  it.each(['', 'Skipped'] as const)("runs the script of a package whose status is '%s'", async (status) => {
    const scripts = await load({ testLevel: 'RunSpecifiedTests', tests: 'A' });

    await install(scripts, [pkg('core@1.2.3-4', status)]);

    expect(executeStageScript).toHaveBeenCalledExactlyOnceWith(
      core,
      'post-install',
      path.join(cwd, 'core'),
      expect.objectContaining({ alias: 'my-org', testLevel: 'RunSpecifiedTests', tests: 'A' }),
    );
  });

  it('ignores packages without a postInstall deployment, near-miss names included', async () => {
    await install(await load({ ciJobToken: undefined }), [pkg('core-extensions@1.0.0-1'), pkg('fflib')]);

    expect(cloneRepo).not.toHaveBeenCalled();
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('clones every repository before the first install', async () => {
    const scripts = await load();

    await scripts.hooks.beforeInstalls?.([pkg('core'), pkg('billing', 'Skipped')]);

    expect(vi.mocked(cloneRepo).mock.calls.map(([{ name }]) => name)).toStrictEqual(['core', 'billing']);
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('stops at a failed script, and runs it again before the later ones on a retry', async () => {
    const error = new Error('script failed');
    vi.mocked(executeStageScript).mockRejectedValueOnce(error);

    await expect(install(await load(), [pkg('core'), pkg('billing')])).rejects.toBe(error);

    expect(error).toMatchObject({ job: 'CORE' });
    expect(scriptsRun()).toStrictEqual(['core']);

    vi.mocked(executeStageScript).mockClear();
    await install(await load(), [pkg('core', 'Skipped'), pkg('billing')]);

    expect(scriptsRun()).toStrictEqual(['core', 'billing']);
  });

  it('warns and carries on when the repository has no script', async () => {
    vi.mocked(cloneRepo).mockResolvedValue(path.join(cwd, 'empty'));

    await install(await load(), [pkg('core')]);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no bin/postInstall.sh'));
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('needs the CI job token to clone', async () => {
    await expect(install(await load({ ciJobToken: undefined }), [pkg('core')])).rejects.toThrow(
      '--ci-job-token is required',
    );
  });

  it('runs nothing for dependencies without a deployment config', async () => {
    await install(await load({ deployConfigFile: undefined }), [pkg('core')]);

    expect(loadAndValidateDeployConfig).not.toHaveBeenCalled();
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  describe("the project's own package", () => {
    it('does nothing when the project has no script', async () => {
      const scripts = await load();

      await expect(scripts.hasOwnScript()).resolves.toBe(false);
      await scripts.runOwnScript();

      expect(executeStageScript).not.toHaveBeenCalled();
    });

    it('runs the local script, without a config entry or a clone', async () => {
      await addScript(cwd);
      const scripts = await load({ deployConfigFile: undefined });

      await expect(scripts.hasOwnScript()).resolves.toBe(true);
      await scripts.runOwnScript();

      expect(cloneRepo).not.toHaveBeenCalled();
      expect(executeStageScript).toHaveBeenCalledExactlyOnceWith(
        { name: 'local' },
        'post-install',
        cwd,
        expect.anything(),
      );
    });
  });
});
