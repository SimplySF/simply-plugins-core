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
import { SfProject, type Connection } from '@salesforce/core';
import {
  GitLabClient,
  type GitLabConfig,
  type GroupMembership,
  type ProjectCreateRefs,
  type TargetResult,
} from '@simplysf/simply-gitlab-core';
import {
  registerUnlockedPackage,
  updatePackageDependencies,
  type PackageDependenciesManageResult,
  type RegisterUnlockedPackageResult,
} from '@simplysf/simply-package-core';
import { customizeTemplate, type CustomizationResult, type TemplateCustomization } from './customizeTemplate.js';
import { cloneProject, commitAndPush, type CommitAndPushResult, type GitCredential, type GitRunner } from './git.js';
import {
  applyProjectBaseline,
  assertGroupMembership,
  createProjectFromTemplate,
  type CreatedProject,
} from './gitlabProject.js';
import { writeSfDevRcVcs, type WriteSfDevRcVcsResult } from './sfDevRcVcs.js';

/** Each step `initProject` runs, in order. */
export type InitProjectStep =
  | 'membership'
  | 'create'
  | 'clone'
  | 'customize'
  | 'sfdevrc'
  | 'push'
  | 'baseline'
  | 'dependencies'
  | 'package'
  | 'push-package';

export type InitProgressEvent = {
  step: InitProjectStep;
  status: 'started' | 'done' | 'skipped';
  /** A short, human-readable note, e.g. the import status while waiting for it. */
  detail?: string;
};

export type InitPackageOptions = {
  /** An authenticated Dev Hub connection. */
  devHub: Connection;
  /** The package's name, which also becomes its alias. */
  name: string;
  /** The package directory, relative to the project root (after customization). */
  path: string;
  description?: string;
  errorNotificationUsername?: string;
  /** Move the dependencies to newer versions before registering. Omitted, they are left as they are. */
  updateDependencies?: 'released' | 'latest';
  /** Defaults to `chore: register the <name> unlocked package`. */
  commitMessage?: string;
};

export type InitProjectOptions = {
  /** Resolved by the caller, e.g. with simply-gitlab-core's `resolveGitLabConfig`. */
  gitlab: GitLabConfig;
  /** The new project: its name, path, namespace, template, visibility, and description. */
  project: ProjectCreateRefs;
  /** Where to clone it. Must not exist, or be empty. */
  targetDir: string;
  /** The template's customization; this package knows no template's placeholders. */
  customization?: TemplateCustomization;
  /** The message of the commit that holds the customization. */
  commitMessage: string;
  /** When set, the token's user must be an active member of this group before anything is created. */
  membershipGroup?: string | number;
  /** A simply-gitlab configuration baseline to hold the new project to. */
  baselineConfigPath?: string;
  /** When set, the package is registered in the Dev Hub, and committed and pushed as a second commit. */
  package?: InitPackageOptions;
  importTimeoutMs?: number;
  importPollIntervalMs?: number;
  git?: GitRunner;
  onProgress?: (event: InitProgressEvent) => void;
};

export type InitProjectResult = {
  membership?: GroupMembership;
  project: CreatedProject;
  targetDir: string;
  customization: CustomizationResult;
  sfDevRc: WriteSfDevRcVcsResult;
  setupCommit: CommitAndPushResult;
  baseline?: TargetResult;
  dependencies?: PackageDependenciesManageResult[];
  package?: RegisterUnlockedPackageResult;
  packageCommit?: CommitAndPushResult;
};

/**
 * A failure after the GitLab project was created. It carries everything that already happened, so
 * a command can say which project exists and what is left to do. Nothing is deleted automatically:
 * deleting a GitLab project cannot be undone, so that stays the user's decision.
 */
export class InitProjectError extends Error {
  public readonly step: InitProjectStep;
  public readonly partial: Partial<InitProjectResult>;

  public constructor(step: InitProjectStep, partial: Partial<InitProjectResult>, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const where = partial.project === undefined ? '' : ` The GitLab project ${partial.project.webUrl} exists.`;
    super(`Project setup stopped at "${step}": ${reason}${where}`, { cause });
    this.name = 'InitProjectError';
    this.step = step;
    this.partial = partial;
  }
}

/** Seams for tests; a caller never needs them. */
export type InitProjectDependencies = {
  createClient: (config: GitLabConfig) => GitLabClient;
  resolveProject: (projectDir: string) => Promise<SfProject>;
  registerUnlockedPackage: typeof registerUnlockedPackage;
  updatePackageDependencies: typeof updatePackageDependencies;
};

const defaultDependencies: InitProjectDependencies = {
  createClient: (config) => new GitLabClient(config),
  resolveProject: (projectDir) => SfProject.resolve(projectDir),
  registerUnlockedPackage,
  updatePackageDependencies,
};

/** Refused before anything is created: cloning into a non-empty directory would fail after the project exists. */
async function assertEmptyTarget(targetDir: string): Promise<void> {
  try {
    const entries = await fs.readdir(targetDir);
    if (entries.length > 0) {
      throw new Error(`${targetDir} already exists and is not empty, so no project was created.`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

/** The host for `.sfdevrc.json`, left out for gitlab.com, which is the provider's default. */
function vcsHost(gitlabUrl: string): string | undefined {
  const { host } = new URL(gitlabUrl);
  return host.toLowerCase() === 'gitlab.com' ? undefined : host;
}

/**
 * Creates a project from a GitLab template, end to end: check membership, create the project and
 * wait for the template import, clone it, apply the template's customization, record the project in
 * `.sfdevrc.json`, commit and push, hold it to a configuration baseline, and register its unlocked
 * package in the Dev Hub. See docs/design/0067-simply-project-init-core.md.
 *
 * Every step is also exported on its own. Nothing here prompts, prints, or reads the environment.
 *
 * @throws An `Error` when nothing was created yet; an {@link InitProjectError}, carrying what was
 * done, once the GitLab project exists.
 */
export async function initProject(
  options: InitProjectOptions,
  dependencies: Partial<InitProjectDependencies> = {},
): Promise<InitProjectResult> {
  const deps = { ...defaultDependencies, ...dependencies };
  const progress = options.onProgress ?? ((): void => undefined);
  const client = deps.createClient(options.gitlab);
  const credential: GitCredential = { token: options.gitlab.token, tokenKind: options.gitlab.tokenKind };
  const targetDir = path.resolve(options.targetDir);

  // Nothing exists yet, so these fail with a plain error.
  let membership: GroupMembership | undefined;
  if (options.membershipGroup === undefined) {
    progress({ step: 'membership', status: 'skipped' });
  } else {
    progress({ step: 'membership', status: 'started' });
    membership = await assertGroupMembership(client, options.membershipGroup);
    progress({ step: 'membership', status: 'done', detail: membership.accessLevelName });
  }
  await assertEmptyTarget(targetDir);

  progress({ step: 'create', status: 'started' });
  const project = await createProjectFromTemplate(client, options.project, {
    importTimeoutMs: options.importTimeoutMs,
    pollIntervalMs: options.importPollIntervalMs,
    onImportPoll: (status) => progress({ step: 'create', status: 'started', detail: `template import ${status}` }),
  });
  progress({ step: 'create', status: 'done', detail: project.webUrl });

  // From here on the project exists, and every failure says so.
  const partial: Partial<InitProjectResult> = { membership, project, targetDir };
  let step: InitProjectStep = 'clone';
  try {
    progress({ step, status: 'started' });
    await cloneProject({ repoUrl: project.httpUrlToRepo, targetDir, credential, git: options.git });
    progress({ step, status: 'done' });

    step = 'customize';
    progress({ step, status: 'started' });
    partial.customization = await customizeTemplate(targetDir, options.customization ?? {});
    progress({ step, status: 'done' });

    step = 'sfdevrc';
    progress({ step, status: 'started' });
    partial.sfDevRc = await writeSfDevRcVcs(targetDir, {
      provider: 'gitlab',
      host: vcsHost(options.gitlab.url),
      projectId: String(project.id),
    });
    progress({ step, status: 'done' });

    step = 'push';
    progress({ step, status: 'started' });
    partial.setupCommit = await commitAndPush({
      projectDir: targetDir,
      message: options.commitMessage,
      credential,
      git: options.git,
    });
    progress({ step, status: 'done', detail: partial.setupCommit.sha });

    step = 'baseline';
    if (options.baselineConfigPath === undefined) {
      progress({ step, status: 'skipped' });
    } else {
      progress({ step, status: 'started' });
      partial.baseline = await applyProjectBaseline(client, project, options.baselineConfigPath);
      progress({
        step,
        status: 'done',
        detail:
          partial.baseline.error === undefined
            ? `${partial.baseline.applied} change(s)`
            : `stopped in ${partial.baseline.failedSection ?? 'a section'}: ${partial.baseline.error}`,
      });
    }

    await registerPackage(options, deps, partial, targetDir, credential, (next) => {
      step = next;
    });
  } catch (error) {
    throw new InitProjectError(step, partial, error);
  }

  return partial as InitProjectResult;
}

/** The Dev Hub half: update the dependencies, register the package, and push both as one commit. */
async function registerPackage(
  options: InitProjectOptions,
  deps: InitProjectDependencies,
  partial: Partial<InitProjectResult>,
  targetDir: string,
  credential: GitCredential,
  enter: (step: InitProjectStep) => void,
): Promise<void> {
  const progress = options.onProgress ?? ((): void => undefined);
  const pkg = options.package;
  if (pkg === undefined) {
    for (const step of ['dependencies', 'package', 'push-package'] as const) progress({ step, status: 'skipped' });
    return;
  }
  const sfProject = await deps.resolveProject(targetDir);

  enter('dependencies');
  if (pkg.updateDependencies === undefined) {
    progress({ step: 'dependencies', status: 'skipped' });
  } else {
    progress({ step: 'dependencies', status: 'started' });
    partial.dependencies = await deps.updatePackageDependencies({
      connection: pkg.devHub,
      project: sfProject,
      mode: pkg.updateDependencies,
    });
    const changed = partial.dependencies.flatMap((dir) => dir.changes).filter((change) => change.changed).length;
    progress({ step: 'dependencies', status: 'done', detail: `${changed} updated` });
  }

  enter('package');
  progress({ step: 'package', status: 'started' });
  partial.package = await deps.registerUnlockedPackage({
    connection: pkg.devHub,
    project: sfProject,
    name: pkg.name,
    path: pkg.path,
    description: pkg.description,
    errorNotificationUsername: pkg.errorNotificationUsername,
  });
  progress({ step: 'package', status: 'done', detail: partial.package.packageId });

  enter('push-package');
  progress({ step: 'push-package', status: 'started' });
  partial.packageCommit = await commitAndPush({
    projectDir: targetDir,
    message: pkg.commitMessage ?? `chore: register the ${pkg.name} unlocked package`,
    credential,
    git: options.git,
  });
  progress({ step: 'push-package', status: 'done', detail: partial.packageCommit.sha });
}
