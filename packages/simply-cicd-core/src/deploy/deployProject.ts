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

import { Duration } from '@salesforce/kit';
import { execa } from 'execa';
import { isSubscriberPackageVersionId } from '@simplysf/simply-core';
import { installPackageVersion } from '@simplysf/simply-package-core';
import type { VcsProviderKind } from '../vcs/index.js';
import { logger } from '../logger.js';
import { getOrgConnection } from '../sfOrg.js';
import { PostInstallScripts, type PostInstallOptions } from './postInstall.js';
import { runDeployStage } from './runDeployStage.js';
import {
  installDeployPackageDependencies,
  printDeploymentSummary,
  runDeployApexTests,
  runDeploymentSteps,
  type OrgAuthConfig,
  type RunApexTestsConfig,
} from './deployCommon.js';

type UpgradeType = 'DeprecateOnly' | 'Mixed' | 'Delete';

type InstallPackageByIdConfig = {
  alias: string | undefined;
  upgradeType: UpgradeType;
  /** Fail, rather than carry on, when the install outlasts the wait. */
  mustFinish: boolean;
};

async function installPackageById(packageId: string, config: InstallPackageByIdConfig): Promise<void> {
  const { alias, upgradeType, mustFinish } = config;
  // An empty alias means the default target org, as `sf package install --target-org ''` did.
  const targetOrgConnection = await getOrgConnection(alias === '' ? undefined : alias);
  const { status, request } = await installPackageVersion({
    targetOrgConnection,
    aliasOrId: packageId,
    apexCompile: 'package',
    upgradeType,
    wait: Duration.minutes(120),
  });
  if (status === 'IN_PROGRESS') {
    const stillInstalling = `Package ${packageId} is still installing after 120 minutes (request ${request.Id}).`;
    if (mustFinish) {
      throw new PackageStillInstallingError(
        `${stillInstalling} Its post-install script can't run until it finishes; check the install in the org, then retry.`,
      );
    }
    // `sf package install` reported this and exited 0, so the stage carried on; keep that, but say so.
    logger.warn(`${stillInstalling} Continuing; check the install in the org.`);
  }
}

class PackageStillInstallingError extends Error {}

/** @returns The `04t` annotated on the git tag at HEAD, or `undefined` (after saying why) if there is none. */
async function findPackageIdInGitTag(): Promise<string | undefined> {
  logger.info('Checking for package version in git tag...');
  const { stdout: currentTagRaw } = await execa('git', ['tag', '--points-at', 'HEAD']);
  const currentTag = currentTagRaw.split('\n')[0].trim();

  if (!currentTag) {
    logger.info('No git tag found at HEAD. Skipping main package installation.');
    return undefined;
  }

  logger.info(`Found git tag ${currentTag}, checking for package ID...`);
  const { stdout: tagAnnotation } = await execa('git', ['tag', '-l', '-n1', currentTag]);
  const parts = tagAnnotation.trim().split(/\s+/);

  if (parts.length <= 1) {
    logger.info(`Git tag ${currentTag} has no annotation. Skipping main package installation.`);
    return undefined;
  }

  const packageId = parts.slice(1).join(' ');
  if (!isSubscriberPackageVersionId(packageId)) {
    logger.info('No 04t package version found in git tag annotation. Skipping main package installation.');
    return undefined;
  }
  return packageId;
}

async function installProjectPackageFromSubscriberId(
  packageId: string,
  { alias, upgradeType, postInstall }: InstallOwnPackageConfig,
): Promise<void> {
  logger.info(`Installing package version from --subscriber-package-version-id: ${packageId}`);
  const mustFinish = await postInstall.planOwnPackage(packageId);
  await installPackageById(packageId, { alias, upgradeType, mustFinish });
  logger.success(`Successfully installed package ${packageId}.`);
  await postInstall.run(packageId);
}

async function installProjectPackageFromGitTag({
  alias,
  upgradeType,
  postInstall,
}: InstallOwnPackageConfig): Promise<void> {
  const warnSkipped = (error: unknown): void =>
    logger.warn(
      `Could not determine package version from git tag: ${(error as Error).message}. Skipping main package installation.`,
    );

  let packageId: string | undefined;
  try {
    packageId = await findPackageIdInGitTag();
  } catch (error) {
    warnSkipped(error);
  }
  if (!packageId) {
    return;
  }

  logger.info(`Found package ID ${packageId} in tag. Installing...`);
  const mustFinish = await postInstall.planOwnPackage(packageId);
  try {
    await installPackageById(packageId, { alias, upgradeType, mustFinish });
  } catch (error) {
    if (error instanceof PackageStillInstallingError) {
      throw error;
    }
    warnSkipped(error);
    return;
  }
  logger.success(`Successfully installed package ${packageId} from git tag.`);
  await postInstall.run(packageId);
}

type InstallOwnPackageConfig = {
  alias: string | undefined;
  upgradeType: UpgradeType;
  postInstall: PostInstallScripts;
};

export type InstallProjectPackageConfig = OrgAuthConfig & {
  subscriberPackageVersionId?: string;
  debug?: boolean;
  upgradeType?: UpgradeType;
};

/**
 * Installs the project's own package into the target org: prioritizes `--subscriber-package-version-id`
 * if given, else looks for a `04t...` package ID annotated on the git tag pointing at HEAD. Then runs
 * the project's post-install script, if it has one.
 */
async function installProjectPackage(
  config: InstallProjectPackageConfig,
  postInstall: PostInstallScripts,
): Promise<void> {
  const { alias, subscriberPackageVersionId, upgradeType = 'Mixed' } = config;
  logger.info('Installing main package...');

  if (subscriberPackageVersionId && isSubscriberPackageVersionId(subscriberPackageVersionId)) {
    await installProjectPackageFromSubscriberId(subscriberPackageVersionId, { alias, upgradeType, postInstall });
  } else {
    await installProjectPackageFromGitTag({ alias, upgradeType, postInstall });
  }
}

export type DeployProjectOptions = OrgAuthConfig &
  RunApexTestsConfig &
  InstallProjectPackageConfig &
  PostInstallOptions & {
    stage: string;
    deployConfigFile?: string;
    deployRulesFile?: string;
    deployProgressFile?: string;
    startFrom?: string;
    tests?: string;
    ciJobToken: string;
    vcsHost?: string;
    vcsProvider: VcsProviderKind;
    installType?: 'All' | 'Delta' | 'Upgrade';
  };

/**
 * Runs a single-package "project" deployment stage: `install-packaged` installs dependencies plus
 * the project's own package and runs each one's post-install script, `run-apex-tests` delegates to the shared Apex test runner, and every
 * other stage runs through the resumable deployment-steps loop against `config/deploy.json`.
 */
export async function deployProject(options: DeployProjectOptions): Promise<void> {
  const { stage, ...config } = options;

  await runDeployStage(stage, options, async () => {
    if (stage === 'install-packaged') {
      const postInstall = await PostInstallScripts.load({
        ...config,
        deployConfigFile: config.deployConfigFile ?? 'config/deploy.json',
        deployRulesFile: config.deployRulesFile ?? 'config/deploy-rules.json',
        hasOwnPackage: true,
      });
      await installDeployPackageDependencies({ ...config, hooks: postInstall.hooks });
      await installProjectPackage(config, postInstall);
    } else if (stage === 'run-apex-tests') {
      await runDeployApexTests(config);
    } else {
      const { deployProgress } = await runDeploymentSteps({
        ...config,
        isProjectDeployment: true,
        stage,
        deployConfigFile: config.deployConfigFile ?? 'config/deploy.json',
        deployProgressFile: config.deployProgressFile ?? 'DEPLOY_PROGRESS.json',
        deployRulesFile: config.deployRulesFile ?? 'config/deploy-rules.json',
      });
      printDeploymentSummary(deployProgress, stage);
    }
  });
}
