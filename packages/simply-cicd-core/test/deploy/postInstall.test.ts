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

const installedListMock = vi.hoisted(() => vi.fn());

vi.mock('@salesforce/packaging', () => ({
  SubscriberPackageVersion: class {
    public static installedList = installedListMock;
    private readonly subscriberPackageId = '033own';
    public async getSubscriberPackageId(): Promise<string> {
      return Promise.resolve(this.subscriberPackageId);
    }
  },
}));
vi.mock('../../src/git.js', () => ({ cloneRepo: vi.fn() }));
vi.mock('../../src/sfOrg.js', () => ({ getOrgConnection: vi.fn() }));
vi.mock('../../src/sfPlugins.js', () => ({ installDeploymentPlugins: vi.fn() }));
vi.mock('../../src/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn(), raw: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../src/deploy/deployCommon.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/deploy/deployCommon.js')>()),
  executeStageScript: vi.fn(),
  loadAndValidateDeployConfig: vi.fn(),
}));

const OLD = '04tOld';
const NEW = '04tNew';

const core = { name: 'core', slug: 'org/core', postInstall: true };
const billing = { name: 'billing', slug: 'org/billing', postInstall: true };

describe('PostInstallScripts', () => {
  let cwd: string;
  let progressFile: string;

  beforeEach(async () => {
    vi.clearAllMocks();
    installedListMock.mockReset();
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'post-install-'));
    progressFile = path.join(cwd, 'POST_INSTALL_PROGRESS.json');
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
      postInstallProgressFile: progressFile,
      hasOwnPackage: false,
      ciJobToken: 'token',
      vcsProvider: 'gitlab',
      ...overrides,
    });
  }

  function pkg(
    name: string,
    Status: PackageToInstall['Status'],
    existing: string,
    target: string = `${name}-${NEW}`,
  ): PackageToInstall {
    return {
      PackageName: name,
      Status,
      ExistingSubscriberPackageVersionId: existing,
      SubscriberPackageVersionId: target,
    };
  }

  async function readUnfinished(): Promise<unknown> {
    return (JSON.parse(await fs.readFile(progressFile, 'utf-8')) as { unfinished: unknown }).unfinished;
  }

  async function writeUnfinished(unfinished: Record<string, string>): Promise<void> {
    await fs.writeFile(progressFile, JSON.stringify({ unfinished }));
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

  it.each([
    ['a fresh install', '', ''],
    ['an upgrade', '', OLD],
  ] as const)('runs the script after %s', async (_case, status, existing) => {
    const scripts = await load({ testLevel: 'RunSpecifiedTests', tests: 'A' });

    await install(scripts, [pkg('core@1.2.3-4', status, existing)]);

    expect(executeStageScript).toHaveBeenCalledExactlyOnceWith(
      core,
      'post-install',
      path.join(cwd, 'core'),
      expect.objectContaining({ alias: 'my-org', testLevel: 'RunSpecifiedTests', tests: 'A' }),
    );
    await expect(readUnfinished()).resolves.toStrictEqual({});
  });

  it.each([
    ['this version is already installed', 'Skipped', NEW],
    ['a newer version is already installed', 'Skipped', OLD],
    ['the same version is reinstalled', '', NEW],
  ] as const)('neither clones nor runs anything when %s', async (_case, status, existing) => {
    await install(await load(), [pkg('core', status, existing, NEW)]);

    expect(cloneRepo).not.toHaveBeenCalled();
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('ignores packages without a postInstall deployment, near-miss names included', async () => {
    await install(await load(), [pkg('core-extensions@1.0.0-1', '', ''), pkg('fflib', '', '')]);

    expect(cloneRepo).not.toHaveBeenCalled();
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('clones and records every planned script before the first install', async () => {
    const scripts = await load();

    await scripts.hooks.beforeInstalls?.([pkg('core', '', ''), pkg('billing', '', OLD)]);

    expect(vi.mocked(cloneRepo).mock.calls.map(([{ name }]) => name)).toStrictEqual(['core', 'billing']);
    await expect(readUnfinished()).resolves.toStrictEqual({ core: `core-${NEW}`, billing: `billing-${NEW}` });
    expect(executeStageScript).not.toHaveBeenCalled();
  });

  it('runs a failed script again on a retry that skips its package, and not a finished one', async () => {
    const error = new Error('script failed');
    vi.mocked(executeStageScript).mockResolvedValueOnce().mockRejectedValueOnce(error);

    await expect(install(await load(), [pkg('billing', '', ''), pkg('core', '', '')])).rejects.toBe(error);

    expect(error).toMatchObject({ job: 'CORE' });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('--rerun-post-install core'));
    await expect(readUnfinished()).resolves.toStrictEqual({ core: `core-${NEW}` });

    vi.mocked(executeStageScript).mockClear();
    await install(await load(), [pkg('billing', 'Skipped', `billing-${NEW}`), pkg('core', 'Skipped', `core-${NEW}`)]);

    expect(scriptsRun()).toStrictEqual(['core']);
    await expect(readUnfinished()).resolves.toStrictEqual({});
  });

  it('treats a 15-character version ID as the same as its 18-character form', async () => {
    const short = '04t1U0000000001';
    await writeUnfinished({ billing: short });

    await install(await load(), [
      pkg('core', '', `${short}AAA`, short),
      pkg('billing', 'Skipped', `${short}AAA`, short),
    ]);

    expect(scriptsRun()).toStrictEqual(['billing']);
  });

  it('drops an unfinished script when the org has moved on to another version', async () => {
    await writeUnfinished({ core: OLD });

    await install(await load(), [pkg('core', 'Skipped', NEW, NEW)]);

    expect(executeStageScript).not.toHaveBeenCalled();
    await expect(readUnfinished()).resolves.toStrictEqual({});
  });

  it('starts fresh, with a warning, from an unreadable progress file', async () => {
    await fs.writeFile(progressFile, '{"unfinished": 1}');

    await install(await load(), [pkg('core', '', '')]);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(progressFile));
    expect(scriptsRun()).toStrictEqual(['core']);
  });

  it('reruns a named script for a skipped package, ignoring blank names', async () => {
    await install(await load({ rerunPostInstall: ['', 'core'] }), [
      pkg('core', 'Skipped', NEW, NEW),
      pkg('billing', 'Skipped', NEW, NEW),
    ]);

    expect(scriptsRun()).toStrictEqual(['core']);
  });

  it('refuses to rerun a name without a post-install script', async () => {
    await expect(load({ rerunPostInstall: ['typo'] })).rejects.toThrow("'typo': the deployments with one are 'core'");
    await expect(load({ rerunPostInstall: ['core'], deployConfigFile: undefined })).rejects.toThrow('none was given');
  });

  it('warns and carries on when the repository has no script', async () => {
    vi.mocked(cloneRepo).mockResolvedValue(path.join(cwd, 'empty'));

    await install(await load(), [pkg('core', '', '')]);

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no bin/postInstall.sh'));
    expect(executeStageScript).not.toHaveBeenCalled();
    await expect(readUnfinished()).resolves.toStrictEqual({});
  });

  it('needs the CI job token only when it has to clone', async () => {
    const scripts = await load({ ciJobToken: undefined });

    await install(scripts, [pkg('core', 'Skipped', NEW, NEW)]);
    await expect(install(scripts, [pkg('core', '', '')])).rejects.toThrow('--ci-job-token is required');
  });

  it('writes no progress file when no deployment has a script', async () => {
    vi.mocked(loadAndValidateDeployConfig).mockResolvedValue(undefined);

    await install(await load(), [pkg('core', '', '')]);

    await expect(fs.access(progressFile)).rejects.toThrow('ENOENT');
  });

  describe("the project's own package", () => {
    const installed = (versionId: string): unknown[] => [
      { SubscriberPackageId: '033other', SubscriberPackageVersionId: 'x' },
      { SubscriberPackageId: '033own', SubscriberPackageVersionId: versionId },
    ];

    it('does not look anything up when the project has no script', async () => {
      const scripts = await load({ hasOwnPackage: true });

      await expect(scripts.planOwnPackage(NEW)).resolves.toBe(false);
      await scripts.run(NEW);

      expect(installedListMock).not.toHaveBeenCalled();
      expect(executeStageScript).not.toHaveBeenCalled();
    });

    it('runs the local script for an upgrade, and again after it failed', async () => {
      await addScript(cwd);
      installedListMock.mockResolvedValueOnce(installed(OLD)).mockResolvedValue(installed(NEW));
      vi.mocked(executeStageScript).mockRejectedValueOnce(new Error('failed'));

      const first = await load({ hasOwnPackage: true });
      await expect(first.planOwnPackage(NEW)).resolves.toBe(true);
      await expect(first.run(NEW)).rejects.toThrow('failed');

      const retry = await load({ hasOwnPackage: true });
      await expect(retry.planOwnPackage(NEW)).resolves.toBe(true);
      await retry.run(NEW);
      expect(executeStageScript).toHaveBeenLastCalledWith({ name: 'local' }, 'post-install', cwd, expect.anything());

      const next = await load({ hasOwnPackage: true });
      await expect(next.planOwnPackage(NEW)).resolves.toBe(false);
    });

    it('can be rerun by name', async () => {
      await addScript(cwd);
      installedListMock.mockResolvedValue(installed(NEW));

      const scripts = await load({ hasOwnPackage: true, rerunPostInstall: ['local'] });

      await expect(scripts.planOwnPackage(NEW)).resolves.toBe(true);
    });
  });
});
