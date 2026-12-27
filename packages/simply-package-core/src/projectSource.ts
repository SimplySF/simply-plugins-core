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

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SfError } from '@salesforce/core';
import { SFDX_PROJECT_FILE_NAME, type SfdxProject } from '@simplysf/simply-core';
import { defaultGitRunner, type GitRunner } from './packageDependenciesClone.js';
import { DependencyRepositorySchema, hasCredentialsInUrl } from './schemas/sfdx-project/dependencyRepositories.js';

export type ReadProjectSourceOptions = {
  /** A local folder, or a git URL (see {@link isGitUrl}). */
  source: string;
  /** Branch, tag, or full commit SHA. Git URLs only. Default: the remote's default branch. */
  ref?: string;
  /** Folder inside the source that holds `sfdx-project.json`. Default: its root. */
  path?: string;
  git?: GitRunner;
};

export type ProjectSource = {
  project: SfdxProject;
  /** Where the project file was read from, for messages. */
  location: string;
  /** The commit that was read, for a git URL. */
  commit?: string;
};

/**
 * Whether `source` is something to hand to git rather than a local folder: it has a URL scheme, or
 * it's scp-like (`git@host:group/repo`). A Windows path such as `C:\projects` is a folder.
 */
export function isGitUrl(source: string): boolean {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source)) return true;
  return /^[^/\\:]+:./.test(source) && !/^[a-z]:/i.test(source);
}

/** Parses a source's `sfdx-project.json`, naming `location` when it isn't usable. */
function parseProject(contents: string, location: string): SfdxProject {
  let project: SfdxProject;
  try {
    project = JSON.parse(contents) as SfdxProject;
  } catch (error) {
    throw new SfError(`${location} is not valid JSON: ${(error as Error).message}`, 'InvalidSourceProjectError');
  }
  if (!Array.isArray(project?.packageDirectories)) {
    throw new SfError(`${location} has no packageDirectories array.`, 'InvalidSourceProjectError');
  }
  return project;
}

/** Runs a git command that talks to the source repository, as a `SourceFetchError` when it fails. */
async function fetching<T>(url: string, ref: string | undefined, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const hint =
      ref !== undefined && /^[0-9a-f]{7,39}$/i.test(ref)
        ? ' If the ref is an abbreviated commit SHA, use all 40 characters.'
        : '';
    throw new SfError(
      `Could not read ${ref === undefined ? url : `${ref} from ${url}`}: ${(error as Error).message}${hint}`,
      'SourceFetchError',
    );
  }
}

/**
 * Reads one file from a git repository without cloning it: one commit is fetched into a temporary
 * bare repository, without file contents, and git then downloads just the file that's asked for.
 */
async function readFromGit(options: ReadProjectSourceOptions, filePath: string): Promise<ProjectSource> {
  const { source: url, ref } = options;
  const run = options.git ?? defaultGitRunner;
  try {
    await run(['--version']);
  } catch (error) {
    throw new SfError(
      `git could not be run. Install git and make sure it's on your PATH. (${(error as Error).message})`,
      'GitNotFoundError',
    );
  }

  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'simply-sync-'));
  // `--git-dir` rather than a working directory, so a GIT_DIR that's already set, as it is inside a
  // git hook, can't redirect these commands to the user's own repository.
  const git = (...args: string[]): Promise<string> => run(['--git-dir', directory, ...args]);
  try {
    await git('init', '--quiet', '--bare');
    await git('remote', 'add', '--', 'origin', url);
    await fetching(url, ref, () =>
      git('fetch', '--quiet', '--depth', '1', '--no-tags', '--filter=blob:none', 'origin', ref ?? 'HEAD'),
    );
    const commit = await git('rev-parse', 'FETCH_HEAD^{commit}');
    const location = `${filePath} in ${url} at ${ref ?? commit.slice(0, 7)}`;
    // The file list is already here, so a missing file isn't mistaken for a failed download.
    if ((await git('ls-tree', commit, '--', filePath)) === '') {
      throw new SfError(`There is no ${location}.`, 'InvalidSourceProjectError');
    }
    const contents = await fetching(url, ref, () => git('show', `${commit}:${filePath}`));
    return { project: parseProject(contents, location), location, commit };
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Reads the project file from a local folder, as it is on disk. */
async function readFromFolder(source: string, filePath: string): Promise<ProjectSource> {
  const location = path.resolve(source, filePath);
  let contents: string;
  try {
    contents = await fs.promises.readFile(location, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new SfError(`There is no ${location}.`, 'InvalidSourceProjectError');
  }
  return { project: parseProject(contents, location), location };
}

/**
 * Reads another project's `sfdx-project.json`, from a local folder or a git repository. Nothing is
 * left on disk, and nothing from the source is run.
 *
 * @throws {SfError} `CredentialsInUrlError`, `InvalidSourceRefError`, `InvalidSourcePathError`,
 * `GitNotFoundError`, `SourceFetchError`, or `InvalidSourceProjectError`.
 */
export async function readProjectSource(options: ReadProjectSourceOptions): Promise<ProjectSource> {
  const { source, ref } = options;
  const remote = isGitUrl(source);

  if (remote && hasCredentialsInUrl(source)) {
    // The URL isn't repeated here, because it holds the credentials.
    throw new SfError(
      'The source URL contains credentials. Remove them and let git supply them instead (an SSH key or a credential helper).',
      'CredentialsInUrlError',
    );
  }
  if (!remote && ref !== undefined) {
    throw new SfError(
      `A source ref needs a git URL, and "${source}" is a local folder, which is read as it is on disk.`,
      'InvalidSourceRefError',
    );
  }
  const { ref: refSchema, path: pathSchema } = DependencyRepositorySchema.shape;
  const checkedRef = refSchema.safeParse(ref);
  if (!checkedRef.success) {
    throw new SfError(`The source ref "${ref ?? ''}" ${checkedRef.error.issues[0].message}.`, 'InvalidSourceRefError');
  }
  const checkedPath = pathSchema.safeParse(options.path);
  if (!checkedPath.success) {
    throw new SfError(
      `The source path "${options.path ?? ''}" ${checkedPath.error.issues[0].message}.`,
      'InvalidSourcePathError',
    );
  }

  const filePath = path.posix.join((options.path ?? '').replaceAll('\\', '/'), SFDX_PROJECT_FILE_NAME);
  return remote ? readFromGit(options, filePath) : readFromFolder(source, filePath);
}
