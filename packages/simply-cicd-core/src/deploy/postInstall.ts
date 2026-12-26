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
import path from 'node:path';
import type { InstallPackageDependenciesHooks, PackageToInstall } from '@simplysf/simply-package-core';
import { cloneRepo } from '../git.js';
import { logger } from '../logger.js';
import { installDeploymentPlugins } from '../sfPlugins.js';
import { createVcsProvider, type VcsProviderKind } from '../vcs/index.js';
import {
  executeStageScript,
  loadAndValidateDeployConfig,
  STAGE_TO_SCRIPT_NAME_MAP,
  type OrgAuthConfig,
  type StageDeployment,
} from './deployCommon.js';
import { isDeploymentDependency } from './deploymentDependency.js';

/** The key `STAGE_TO_SCRIPT_NAME_MAP` has the script under. Not a stage of its own: it runs inside `install-packaged`. */
const POST_INSTALL = 'post-install';

/** The deployment name of the repository the pipeline runs in, and so of a project's own package. */
const LOCAL = 'local';

export type PostInstallConfig = OrgAuthConfig & {
  /** Omit when there is no deployment config, and so no dependency with a post-install script. */
  deployConfigFile?: string;
  deployRulesFile: string;
  debug?: boolean;
  testLevel?: string;
  tests?: string;
  /** Only needed once a dependency's repository has to be cloned. */
  ciJobToken?: string;
  vcsHost?: string;
  vcsProvider: VcsProviderKind;
};

type PlannedScript = { deployment: StageDeployment; repoDir: string };

async function hasPostInstallScript(repoDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(repoDir, 'bin', STAGE_TO_SCRIPT_NAME_MAP[POST_INSTALL]));
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs each package's `bin/postInstall.sh` once `install-packaged` is done with that package, before
 * the next one installs. A script runs on every deployment, also when its package was already
 * installed, so a retry repeats one that failed. See docs/design/0086.
 */
export class PostInstallScripts {
  /** Pass to the package dependency install. */
  public readonly hooks: InstallPackageDependenciesHooks;

  /** Keyed by the `04t` each script follows. */
  private readonly planned = new Map<string, PlannedScript>();

  private constructor(
    private readonly config: PostInstallConfig,
    private readonly deployments: StageDeployment[],
  ) {
    this.hooks = {
      beforeInstalls: (packages): Promise<void> => this.planDependencies(packages),
      afterPackage: async ({ SubscriberPackageVersionId }): Promise<void> => {
        const script = this.planned.get(SubscriberPackageVersionId);
        if (script) {
          await this.run(script);
        }
      },
    };
  }

  /**
   * Reads the deployment config. Changes nothing.
   *
   * @throws {Error} If the config is invalid.
   */
  public static async load(config: PostInstallConfig): Promise<PostInstallScripts> {
    const deployConfig =
      config.deployConfigFile === undefined
        ? undefined
        : await loadAndValidateDeployConfig(config.deployConfigFile, config.deployRulesFile);
    const deployments = (deployConfig?.deployments ?? []).filter(
      ({ name, postInstall }) => postInstall && name.toLowerCase() !== LOCAL,
    );
    return new PostInstallScripts(config, deployments);
  }

  /** Whether the project's own package has a script. It needs no config entry, as with its other local scripts. */
  // eslint-disable-next-line class-methods-use-this -- the counterpart of runOwnScript
  public async hasOwnScript(): Promise<boolean> {
    return hasPostInstallScript(process.cwd());
  }

  /** Runs the script of the project's own package, if it has one. */
  public async runOwnScript(): Promise<void> {
    if (await this.hasOwnScript()) {
      await this.run({ deployment: { name: LOCAL }, repoDir: process.cwd() });
    }
  }

  private async run({ deployment, repoDir }: PlannedScript): Promise<void> {
    const { name } = deployment;

    logger.info(`Running the post-install script of '${name}'...`);
    try {
      await installDeploymentPlugins(this.config.debug, repoDir);
      await executeStageScript(deployment, POST_INSTALL, repoDir, this.config);
    } catch (error) {
      logger.error(`The post-install script of '${name}' failed. A retry runs it again.`);
      (error as Error & { job?: string }).job = name.toUpperCase();
      throw error;
    }
    logger.success(`Post-install script of '${name}' completed.`);
  }

  /** Clones every repository a script is needed from, so that a wrong slug or ref fails before the org changes. */
  private async planDependencies(packages: readonly PackageToInstall[]): Promise<void> {
    for (const { PackageName, SubscriberPackageVersionId } of packages) {
      const deployment = this.deployments.find(({ name }) => isDeploymentDependency(PackageName, name));
      if (!deployment) {
        continue;
      }
      // eslint-disable-next-line no-await-in-loop -- one clone at a time keeps the job log readable
      const repoDir = await this.clone(deployment);
      // eslint-disable-next-line no-await-in-loop
      if (await hasPostInstallScript(repoDir)) {
        this.planned.set(SubscriberPackageVersionId, { deployment, repoDir });
      } else {
        logger.warn(
          `Deployment '${deployment.name}' sets 'postInstall', but its repository has no ` +
            `bin/${STAGE_TO_SCRIPT_NAME_MAP[POST_INSTALL]}. Nothing will run after its package.`,
        );
      }
    }
  }

  private async clone({ name, slug, ref }: StageDeployment): Promise<string> {
    const { ciJobToken, vcsHost, vcsProvider } = this.config;
    if (!ciJobToken) {
      throw new Error(`--ci-job-token is required to clone the repository of '${name}' for its post-install script.`);
    }
    return cloneRepo(
      { name, slug: slug ?? '', ref },
      {
        ciJobToken,
        vcsProvider: createVcsProvider(vcsProvider, { host: vcsHost, token: ciJobToken, tokenKind: 'job' }),
      },
    );
  }
}
