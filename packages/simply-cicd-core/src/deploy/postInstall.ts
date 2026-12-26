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
import { SubscriberPackageVersion } from '@salesforce/packaging';
import type { InstallPackageDependenciesHooks, PackageToInstall } from '@simplysf/simply-package-core';
import { cloneRepo } from '../git.js';
import { logger } from '../logger.js';
import { postInstallProgressSchema, type PostInstallProgress } from '../schemas/postInstallProgress.js';
import { getOrgConnection } from '../sfOrg.js';
import { installDeploymentPlugins } from '../sfPlugins.js';
import { createVcsProvider, type VcsProviderKind } from '../vcs/index.js';
import { writeJsonAtomically } from './atomicJson.js';
import {
  executeStageScript,
  loadAndValidateDeployConfig,
  loadValidatedJsonFile,
  STAGE_TO_SCRIPT_NAME_MAP,
  type OrgAuthConfig,
  type StageDeployment,
} from './deployCommon.js';
import { isDeploymentDependency } from './deploymentDependency.js';

/** The key `STAGE_TO_SCRIPT_NAME_MAP` has the script under. Not a stage of its own: it runs inside `install-packaged`. */
const POST_INSTALL = 'post-install';

/** The deployment name of the repository the pipeline runs in, and so of a project's own package. */
const LOCAL = 'local';

/** The `install-packaged` options that post-install scripts use. */
export type PostInstallOptions = {
  /** Where unfinished post-install scripts are recorded. Default: `POST_INSTALL_PROGRESS.json`. */
  postInstallProgressFile?: string;
  /**
   * Deployments whose post-install script runs even if their package is already installed; `local` is
   * the project's own package. Blank names are ignored.
   */
  rerunPostInstall?: string[];
};

export type PostInstallConfig = OrgAuthConfig &
  PostInstallOptions & {
    /** Omit when there is no deployment config, and so no dependency with a post-install script. */
    deployConfigFile?: string;
    deployRulesFile: string;
    /** Whether the stage also installs this repository's own package, whose script needs no config entry. */
    hasOwnPackage: boolean;
    debug?: boolean;
    testLevel?: string;
    tests?: string;
    /** Only needed once a dependency's repository has to be cloned. */
    ciJobToken?: string;
    vcsHost?: string;
    vcsProvider: VcsProviderKind;
  };

/** A script this run will execute, once its package is installed. */
type PlannedScript = { deployment: StageDeployment; repoDir: string };

/** A package as the install analysis found it. */
type PackageState = { existingVersionId: string; versionId: string; willInstall: boolean };

async function loadPostInstallProgress(progressFile: string): Promise<PostInstallProgress> {
  try {
    return await loadValidatedJsonFile(progressFile, postInstallProgressSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.warn(
        `Could not read or validate ${progressFile}: ${(error as Error).message}. ` +
          'Post-install scripts an earlier attempt left unfinished will not run again.',
      );
    }
    return { unfinished: {} };
  }
}

async function hasPostInstallScript(repoDir: string): Promise<boolean> {
  try {
    await fs.access(path.join(repoDir, 'bin', STAGE_TO_SCRIPT_NAME_MAP[POST_INSTALL]));
    return true;
  } catch {
    return false;
  }
}

/** Compares record IDs by their first 15 characters: `sfdx-project.json` may hold either form, and the org returns 18. */
function isSameId(a: string, b: string): boolean {
  return a.slice(0, 15) === b.slice(0, 15);
}

/** @returns The version of `packageVersionId`'s package that's installed in the org, or `''` if none is. */
async function getInstalledVersionId(packageVersionId: string, alias: string | undefined): Promise<string> {
  const connection = await getOrgConnection(alias === '' ? undefined : alias);
  const [installedPackages, subscriberPackageId] = await Promise.all([
    SubscriberPackageVersion.installedList(connection),
    new SubscriberPackageVersion({ aliasOrId: packageVersionId, connection, password: '' }).getSubscriberPackageId(),
  ]);
  return (
    installedPackages.find((row) => row.SubscriberPackageId === subscriberPackageId)?.SubscriberPackageVersionId ?? ''
  );
}

/**
 * Runs each package's `bin/postInstall.sh` right after `install-packaged` installs it, before the next
 * package installs. A script runs when its package was freshly installed or changed version, or when
 * an earlier attempt installed the package but didn't finish the script. See docs/design/0086.
 */
export class PostInstallScripts {
  /** Pass to the package dependency install. */
  public readonly hooks: InstallPackageDependenciesHooks;

  /** Keyed by the `04t` each script follows. */
  private readonly planned = new Map<string, PlannedScript>();

  private constructor(
    private readonly config: PostInstallConfig,
    private readonly deployments: StageDeployment[],
    private readonly rerun: ReadonlySet<string>,
    private readonly progressFile: string,
    private readonly progress: PostInstallProgress,
  ) {
    this.hooks = {
      beforeInstalls: (packages): Promise<void> => this.planDependencies(packages),
      afterPackage: (packageToInstall): Promise<void> => this.run(packageToInstall.SubscriberPackageVersionId),
    };
  }

  /**
   * Reads the deployment config and any unfinished scripts. Changes nothing.
   *
   * @throws {Error} If the config is invalid, or `rerunPostInstall` names a deployment without a
   * post-install script.
   */
  public static async load(config: PostInstallConfig): Promise<PostInstallScripts> {
    const deployConfig =
      config.deployConfigFile === undefined
        ? undefined
        : await loadAndValidateDeployConfig(config.deployConfigFile, config.deployRulesFile);
    const deployments = (deployConfig?.deployments ?? []).filter(
      ({ name, postInstall }) => postInstall && name.toLowerCase() !== LOCAL,
    );

    const rerun = new Set((config.rerunPostInstall ?? []).map((name) => name.trim()).filter(Boolean));
    const known = [...deployments.map(({ name }) => name), ...(config.hasOwnPackage ? [LOCAL] : [])];
    const unknown = [...rerun].filter((name) => !known.includes(name));
    if (unknown.length > 0) {
      throw new Error(
        `Cannot rerun the post-install script of ${unknown.map((name) => `'${name}'`).join(', ')}: ` +
          (known.length > 0
            ? `the deployments with one are ${known.map((name) => `'${name}'`).join(', ')}.`
            : `no deployment sets 'postInstall' in ${config.deployConfigFile ?? 'a deployment config (none was given)'}.`),
      );
    }

    const progressFile = config.postInstallProgressFile ?? 'POST_INSTALL_PROGRESS.json';
    return new PostInstallScripts(
      config,
      deployments,
      rerun,
      progressFile,
      await loadPostInstallProgress(progressFile),
    );
  }

  /**
   * Decides whether the project's own package gets its script, before that package is installed.
   *
   * @returns Whether `run(versionId)` will execute one.
   */
  public async planOwnPackage(versionId: string): Promise<boolean> {
    const repoDir = process.cwd();
    if (!(await hasPostInstallScript(repoDir))) {
      return false;
    }
    const existingVersionId = await getInstalledVersionId(versionId, this.config.alias);
    const isPlanned = this.shouldRun(LOCAL, { existingVersionId, versionId, willInstall: true });
    if (isPlanned) {
      this.plan(versionId, { deployment: { name: LOCAL }, repoDir });
    }
    await this.saveProgress();
    return isPlanned;
  }

  /** Runs the script planned for the package version that was just installed, if there is one. */
  public async run(versionId: string): Promise<void> {
    const script = this.planned.get(versionId);
    if (!script) {
      return;
    }
    const { deployment, repoDir } = script;
    const { name } = deployment;

    logger.info(`Running the post-install script of '${name}'...`);
    try {
      await installDeploymentPlugins(this.config.debug, repoDir);
      await executeStageScript(deployment, POST_INSTALL, repoDir, this.config);
    } catch (error) {
      logger.error(
        `The post-install script of '${name}' did not finish. A retry runs it again if it can read ` +
          `${this.progressFile}. If it can't, retry with --rerun-post-install ${name}.`,
      );
      (error as Error & { job?: string }).job = name.toUpperCase();
      throw error;
    }

    this.planned.delete(versionId);
    delete this.progress.unfinished[name];
    await this.saveProgress();
    logger.success(`Post-install script of '${name}' completed.`);
  }

  /**
   * Clones every repository a script is needed from, so that a wrong slug or ref fails before the org
   * changes, and records those scripts as unfinished.
   */
  private async planDependencies(packages: readonly PackageToInstall[]): Promise<void> {
    if (this.deployments.length === 0) {
      return;
    }
    for (const packageToInstall of packages) {
      const deployment = this.deployments.find(({ name }) =>
        isDeploymentDependency(packageToInstall.PackageName, name),
      );
      if (!deployment) {
        continue;
      }
      const versionId = packageToInstall.SubscriberPackageVersionId;
      const isNeeded = this.shouldRun(deployment.name, {
        existingVersionId: packageToInstall.ExistingSubscriberPackageVersionId,
        versionId,
        willInstall: packageToInstall.Status !== 'Skipped',
      });
      if (!isNeeded) {
        continue;
      }

      // eslint-disable-next-line no-await-in-loop -- one clone at a time keeps the job log readable
      const repoDir = await this.clone(deployment);
      // eslint-disable-next-line no-await-in-loop
      if (await hasPostInstallScript(repoDir)) {
        this.plan(versionId, { deployment, repoDir });
      } else {
        logger.warn(
          `Deployment '${deployment.name}' sets 'postInstall', but its repository has no ` +
            `bin/${STAGE_TO_SCRIPT_NAME_MAP[POST_INSTALL]}. Nothing will run after it installs.`,
        );
        delete this.progress.unfinished[deployment.name];
      }
    }
    await this.saveProgress();
  }

  private shouldRun(name: string, { existingVersionId, versionId, willInstall }: PackageState): boolean {
    const isInstalled = isSameId(existingVersionId, versionId);
    if (this.rerun.has(name) || (willInstall && !isInstalled)) {
      return true;
    }
    if (isInstalled && isSameId(this.progress.unfinished[name] ?? '', versionId)) {
      logger.info(`The post-install script of '${name}' did not finish in an earlier attempt, so it will run again.`);
      return true;
    }
    // Whatever was left unfinished was for a version the org no longer has.
    delete this.progress.unfinished[name];
    logger.info(`Package '${name}' is not being installed or upgraded, so its post-install script will not run.`);
    return false;
  }

  /** Recorded before the install, so that a job stopped between the install and the script is covered too. */
  private plan(versionId: string, script: PlannedScript): void {
    this.planned.set(versionId, script);
    this.progress.unfinished[script.deployment.name] = versionId;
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

  /**
   * Written even when nothing is left unfinished: a CI cache keeps the previous copy of a file that is
   * missing when the job ends, which would bring finished scripts back.
   */
  private async saveProgress(): Promise<void> {
    await writeJsonAtomically(this.progressFile, this.progress);
  }
}
