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
import chalk from 'chalk';
import { defaultGitRunner } from '@simplysf/simply-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addGitRemote } from '../../src/git.js';
import { logger } from '../../src/logger.js';
import { getOrgInstanceUrl } from '../../src/sfOrg.js';
import {
  installPackageDependencies as installPackageDependenciesCommon,
  resolveUpgradedPackages,
} from '../../src/sfPackages.js';
import {
  determineDeployConfigFile,
  loadProgress,
  printDeploymentSummary,
  runDeploymentSteps,
  updateProgress,
} from '../../src/deploy/deployCommon.js';
import { deployHappySoup } from '../../src/deploy/deployHappySoup.js';
import { mergeReleaseMergeRequest } from '../../src/happySoup/mergeReleaseMergeRequest.js';
import { loadReleaseConfig } from '../../src/happySoup/releaseConfig.js';

chalk.level = 0;

vi.mock('@simplysf/simply-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@simplysf/simply-core')>();
  return { ...actual, defaultGitRunner: vi.fn() };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    promises: { ...actual.promises, access: vi.fn(), copyFile: vi.fn(), readFile: vi.fn(), writeFile: vi.fn() },
  };
});
vi.mock('../../src/git.js', () => ({ addGitRemote: vi.fn() }));
vi.mock('../../src/logger.js', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    log: vi.fn(),
    raw: vi.fn(),
    debug: vi.fn(),
  },
}));
vi.mock('../../src/sfOrg.js', () => ({ getOrgInstanceUrl: vi.fn() }));
vi.mock('../../src/sfPlugins.js', () => ({ installDeploymentPlugins: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../src/sfPackages.js', () => ({
  installPackageDependencies: vi.fn().mockResolvedValue([]),
  resolveUpgradedPackages: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/happySoup/mergeReleaseMergeRequest.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/happySoup/mergeReleaseMergeRequest.js')>()),
  mergeReleaseMergeRequest: vi.fn(),
}));
vi.mock('../../src/happySoup/releaseConfig.js', () => ({
  loadReleaseConfig: vi.fn(() => ({ config: { productionBranch: 'environment/production' } })),
}));
const postInstallMock = vi.hoisted(() => ({
  hooks: { afterPackage: vi.fn() },
  load: vi.fn(),
}));
vi.mock('../../src/deploy/postInstall.js', () => ({ PostInstallScripts: { load: postInstallMock.load } }));
vi.mock('../../src/deploy/deployCommon.js', () => ({
  determineDeployConfigFile: vi.fn(),
  loadProgress: vi.fn().mockResolvedValue({}),
  updateProgress: vi.fn(),
  runDeploymentSteps: vi.fn(),
  printDeploymentSummary: vi.fn(),
}));

const baseOptions = { vcsHost: 'gitlab.com', vcsProvider: 'gitlab' as const };

describe('deployHappySoup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    postInstallMock.load.mockResolvedValue(postInstallMock);
    vi.mocked(addGitRemote).mockResolvedValue('test-remote');
    vi.mocked(defaultGitRunner).mockResolvedValue('');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("'install-packaged' stage", () => {
    it('passes --upgrade-type through to the dependency install', async () => {
      vi.mocked(installPackageDependenciesCommon).mockResolvedValueOnce([] as never);

      await deployHappySoup({ ...baseOptions, stage: 'install-packaged', alias: 'my-org', upgradeType: 'Delete' });

      expect(installPackageDependenciesCommon).toHaveBeenCalledWith(expect.objectContaining({ upgradeType: 'Delete' }));
    });

    it('installs dependencies and persists an empty upgradedPackages list when nothing upgraded', async () => {
      const installResults = [
        { PackageName: 'A', ExistingSubscriberPackageVersionId: '', SubscriberPackageVersionId: '04t1', Status: '' },
      ];
      vi.mocked(installPackageDependenciesCommon).mockResolvedValueOnce(installResults as never);

      await deployHappySoup({ ...baseOptions, stage: 'install-packaged', alias: 'my-org' });

      expect(installPackageDependenciesCommon).toHaveBeenCalledWith({
        alias: 'my-org',
        wait: undefined,
        installType: undefined,
        hooks: postInstallMock.hooks,
      });
      expect(resolveUpgradedPackages).toHaveBeenCalledWith(installResults, { packagingDevhub: undefined });
      expect(loadProgress).toHaveBeenCalledWith('DEPLOY_PROGRESS.json');
      expect(updateProgress).toHaveBeenCalledWith('DEPLOY_PROGRESS.json', { upgradedPackages: [] });
      expect(logger.success).toHaveBeenCalledWith(
        expect.stringMatching(/Completed stage install-packaged in \d+(\.\d+)?s/),
      );
    });

    it('persists the upgraded packages resolveUpgradedPackages returns', async () => {
      const upgradedPackages = [
        {
          packageName: 'MyDependency',
          prevVersionId: '04t000000000001AAA',
          targetVersionId: '04t000000000002AAA',
          targetTag: 'abc123',
        },
      ];
      vi.mocked(resolveUpgradedPackages).mockResolvedValueOnce(upgradedPackages);
      vi.mocked(loadProgress).mockResolvedValueOnce({ preDestructive: 'some-job' });

      await deployHappySoup({ ...baseOptions, stage: 'install-packaged' });

      expect(updateProgress).toHaveBeenCalledWith('DEPLOY_PROGRESS.json', {
        preDestructive: 'some-job',
        upgradedPackages,
      });
    });

    it('loads post-install scripts from the config derived from the branch', async () => {
      vi.mocked(determineDeployConfigFile).mockReturnValueOnce('deployment-configs/2026-10-19.json');

      await deployHappySoup({ ...baseOptions, stage: 'install-packaged', sourceBranchName: 'release/2026-10-19' });

      expect(postInstallMock.load).toHaveBeenCalledWith(
        expect.objectContaining({ deployConfigFile: 'deployment-configs/2026-10-19.json' }),
      );
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('installs, with a warning, when there is no deployment config to read', async () => {
      await deployHappySoup({ ...baseOptions, stage: 'install-packaged' });

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('Post-install scripts will not run'));
      expect(installPackageDependenciesCommon).toHaveBeenCalledOnce();
    });

    it('uses the configured deploy progress file', async () => {
      await deployHappySoup({
        ...baseOptions,
        stage: 'install-packaged',
        deployProgressFile: 'custom-progress.json',
      });

      expect(loadProgress).toHaveBeenCalledWith('custom-progress.json');
      expect(updateProgress).toHaveBeenCalledWith('custom-progress.json', expect.any(Object));
    });
  });

  describe("'tag-deployment' stage", () => {
    const baseTagOptions = {
      ...baseOptions,
      stage: 'tag-deployment',
      alias: 'my-org',
      ciPipelineId: '123',
      ciProjectPath: 'proj/path',
      projectAccessToken: 'token',
    };

    beforeEach(() => {
      vi.mocked(getOrgInstanceUrl).mockResolvedValue('https://my-instance.salesforce.com');

      vi.useFakeTimers();
      vi.setSystemTime(new Date('2023-10-27T10:00:00.000Z'));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('should create a simple git tag', async () => {
      await deployHappySoup(baseTagOptions);

      expect(getOrgInstanceUrl).toHaveBeenCalledWith('my-org');
      expect(defaultGitRunner).toHaveBeenCalledWith([
        'tag',
        '-m',
        expect.stringContaining('deployed to org my-instance'),
        'deployed--my-instance-20231027.0600',
      ]);
      expect(defaultGitRunner).toHaveBeenCalledWith(['push', 'test-remote', '--tags']);
      expect(logger.success).toHaveBeenCalledWith(
        expect.stringMatching(/Completed stage tag-deployment in \d+(\.\d+)?s/),
      );
    });

    it('should create a git tag with pipeline and MR info', async () => {
      await deployHappySoup({
        ...baseTagOptions,
        ciPipelineUrl: 'http://pipeline.url',
        ciMergeRequestProjectUrl: 'http://mr.url',
        ciMergeRequestIid: '456',
      });

      const expectedMessage =
        'deployed to org my-instance at 20231027.0600 Associated pipeline - http://pipeline.url Associated merge request - http://mr.url/-/merge_requests/456';
      expect(defaultGitRunner).toHaveBeenCalledWith([
        'tag',
        '-m',
        expectedMessage,
        'deployed--my-instance-20231027.0600',
      ]);
    });
  });

  describe("'deployment-close-out' stage", () => {
    const baseCloseoutOptions = {
      ...baseOptions,
      stage: 'deployment-close-out',
      sourceBranchName: 'feature/T-123-my-feature',
      ciCommitRefName: 'feature/T-123-my-feature',
      ciPipelineId: '123',
      ciProjectPath: 'proj/path',
      projectAccessToken: 'token',
    };

    it('should archive release-specific deployment config', async () => {
      vi.mocked(fs.access).mockResolvedValue(undefined);

      await deployHappySoup({ ...baseCloseoutOptions, deployReleaseDate: '2023-10-27' });

      expect(fs.access).toHaveBeenCalledWith('deployment-configs/2023-10-27.json');
      expect(fs.copyFile).toHaveBeenCalledWith('deployment-configs/2023-10-27.json', 'config/deploy.json');
      expect(defaultGitRunner).toHaveBeenCalledWith([
        'commit',
        '-m',
        'Archiving deploy.json [skip ci]',
        'config/deploy.json',
      ]);
      expect(defaultGitRunner).toHaveBeenCalledWith(['push', 'test-remote']);
    });

    it('should archive branch-specific deployment config', async () => {
      vi.mocked(determineDeployConfigFile).mockReturnValue('deployment-configs/T-123-my-feature.json');
      vi.mocked(fs.access).mockResolvedValue(undefined);

      await deployHappySoup(baseCloseoutOptions);

      expect(determineDeployConfigFile).toHaveBeenCalledWith('feature/T-123-my-feature', undefined);
      expect(fs.access).toHaveBeenCalledWith('deployment-configs/T-123-my-feature.json');
      expect(fs.copyFile).toHaveBeenCalledWith('deployment-configs/T-123-my-feature.json', 'config/deploy.json');
      expect(defaultGitRunner).toHaveBeenCalledWith([
        'commit',
        '-m',
        'Archiving deploy.json [skip ci]',
        'config/deploy.json',
      ]);
    });

    it('should remove obsolete config/deploy.json if no other config is found', async () => {
      vi.mocked(determineDeployConfigFile).mockReturnValue(undefined);
      vi.mocked(fs.access).mockImplementation(async (p) => {
        if (String(p).startsWith('deployment-configs')) {
          throw new Error('ENOENT');
        }
        return undefined;
      });

      await deployHappySoup(baseCloseoutOptions);

      expect(fs.copyFile).not.toHaveBeenCalled();
      expect(defaultGitRunner).toHaveBeenCalledWith(['rm', 'config/deploy.json']);
      expect(defaultGitRunner).toHaveBeenCalledWith([
        'commit',
        '-m',
        'Removing obsolete config/deploy.json [skip ci]',
        'config/deploy.json',
      ]);
    });

    it('should warn if no deploy.json is found to archive', async () => {
      vi.mocked(determineDeployConfigFile).mockReturnValue(undefined);
      vi.mocked(fs.access).mockRejectedValue(new Error('ENOENT'));

      await deployHappySoup(baseCloseoutOptions);

      expect(fs.copyFile).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith('Unable to find a deploy.json to archive.');
    });
  });

  describe("'merge-release' stage", () => {
    const mergeOptions = {
      ...baseOptions,
      stage: 'merge-release',
      ciCommitRefName: 'release/2026-10-19',
      ciCommitSha: 'deployed0000',
      ciProjectPath: 'group/proj',
      projectAccessToken: 'token',
    };
    const result = {
      mergeRequest: { iid: 42, title: 'Release 2026-10-19', webUrl: 'https://mr/42' },
      headSha: 'archive00000',
      closeOutCommits: ['archive00000'],
      warnings: [],
    };

    it('merges into productionBranch from config/release.json by default', async () => {
      vi.mocked(mergeReleaseMergeRequest).mockResolvedValue({ ...result, status: 'Merged', mergeCommitSha: 'm1' });

      await deployHappySoup(mergeOptions);

      expect(loadReleaseConfig).toHaveBeenCalled();
      expect(mergeReleaseMergeRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          vcs: { provider: expect.objectContaining({ kind: 'gitlab' }), project: 'group/proj' },
          sourceBranch: 'release/2026-10-19',
          targetBranch: 'environment/production',
          deployedSha: 'deployed0000',
          mergeRequestIid: undefined,
          waitMinutes: 10,
        }),
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Merged MR "Release 2026-10-19" (https://mr/42) into environment/production as m1.',
      );
    });

    it('passes an explicit target, iid, wait, and merge options through', async () => {
      vi.mocked(mergeReleaseMergeRequest).mockResolvedValue({ ...result, status: 'Would merge' });

      await deployHappySoup({
        ...mergeOptions,
        targetBranch: 'main',
        mergeRequestIid: '42',
        wait: '3',
        squash: true,
        removeSourceBranch: true,
        dryRun: true,
      });

      expect(mergeReleaseMergeRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          targetBranch: 'main',
          mergeRequestIid: 42,
          waitMinutes: 3,
          squash: true,
          removeSourceBranch: true,
          dryRun: true,
        }),
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Would merge MR "Release 2026-10-19" (https://mr/42) into main at archive00000.',
      );
    });

    it('rejects an iid that is not a positive whole number', async () => {
      await expect(deployHappySoup({ ...mergeOptions, mergeRequestIid: 'abc' })).rejects.toThrow(
        '--merge-request-iid must be a positive whole number, not "abc".',
      );
      expect(mergeReleaseMergeRequest).not.toHaveBeenCalled();
    });
  });

  describe('generic deployment stages', () => {
    beforeEach(() => {
      vi.mocked(runDeploymentSteps).mockResolvedValue({ deployProgress: { durations: {} } });
    });

    it('should call runDeploymentSteps with a derived config path', async () => {
      vi.mocked(determineDeployConfigFile).mockReturnValue('deployment-configs/T-123.json');

      await deployHappySoup({ ...baseOptions, stage: 'pre-destructive', sourceBranchName: 'feature/T-123' });

      expect(runDeploymentSteps).toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'pre-destructive', deployConfigFile: 'deployment-configs/T-123.json' }),
      );
      expect(printDeploymentSummary).toHaveBeenCalled();
    });

    it('should use the explicit deployConfigFile if provided', async () => {
      vi.mocked(determineDeployConfigFile).mockImplementation((_sourceBranch, configFile) => configFile);

      await deployHappySoup({
        ...baseOptions,
        stage: 'post-deploy',
        sourceBranchName: 'feature/T-123',
        deployConfigFile: 'my-special-config.json',
      });

      expect(runDeploymentSteps).toHaveBeenCalledWith(
        expect.objectContaining({ stage: 'post-deploy', deployConfigFile: 'my-special-config.json' }),
      );
    });
  });

  it('should rethrow (with a job-context banner) on failure', async () => {
    const error = Object.assign(new Error('Deployment failed'), { job: 'MY-JOB' });
    vi.mocked(runDeploymentSteps).mockRejectedValue(error);
    vi.mocked(determineDeployConfigFile).mockReturnValue(undefined);

    await expect(deployHappySoup({ ...baseOptions, stage: 'deploy-unpackaged' })).rejects.toThrow(error);

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringMatching(/Failed stage deploy-unpackaged for MY-JOB after \d+(\.\d+)?s/),
    );
    expect(logger.raw).toHaveBeenCalledWith(error.message);
  });
});
