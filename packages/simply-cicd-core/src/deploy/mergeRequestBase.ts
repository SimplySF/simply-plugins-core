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
import { defaultGitRunner, SFDX_PROJECT_FILE_NAME, type GitRunner, type SfdxProject } from '@simplysf/simply-core';
import { logger } from '../logger.js';

/** The merge request (GitLab) or pull request (GitHub) a pipeline is running for. */
export type MergeRequestContext = {
  /**
   * The target-branch commit the CI platform reports. `undefined` when the pipeline is for a merge
   * request but the platform didn't say what it's based on.
   */
  baseSha?: string;
  /** GitHub only: the test merge commit the run is for. Its first parent is the exact base. */
  mergeSha?: string;
  /**
   * Whether `baseSha` is the target branch's tip, which may have moved on since the merge request
   * branched off. The commit to compare with is then its merge base with `HEAD`.
   */
  baseIsBranchTip: boolean;
};

type GitHubEvent = { pull_request?: { base?: { sha?: string } } };

/**
 * The merge request this pipeline runs for, from the variables GitLab CI and GitHub Actions define
 * on their own, or `undefined` outside one (a branch pipeline, a local run).
 */
export async function detectMergeRequest(
  env: NodeJS.ProcessEnv = process.env,
): Promise<MergeRequestContext | undefined> {
  if (env.CI_MERGE_REQUEST_IID) {
    // The target branch SHA is only set in a merged results pipeline. The checkout there already
    // contains the target branch, so the diff base would blame this merge request for its changes.
    // GitLab leaves it empty, not unset, in other pipelines.
    const candidates = [env.CI_MERGE_REQUEST_TARGET_BRANCH_SHA, env.CI_MERGE_REQUEST_DIFF_BASE_SHA];
    return { baseSha: candidates.find(Boolean), baseIsBranchTip: false };
  }

  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_PATH) {
    const event = JSON.parse(await fs.readFile(env.GITHUB_EVENT_PATH, 'utf-8')) as GitHubEvent;
    if (event.pull_request) {
      return {
        baseSha: event.pull_request.base?.sha,
        mergeSha: /^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF ?? '') ? env.GITHUB_SHA : undefined,
        baseIsBranchTip: true,
      };
    }
  }

  return undefined;
}

async function git(runner: GitRunner, cwd: string, ...args: string[]): Promise<string> {
  return runner(args, { cwd });
}

async function hasCommit(runner: GitRunner, cwd: string, sha: string): Promise<boolean> {
  try {
    await git(runner, cwd, 'cat-file', '-e', `${sha}^{commit}`);
    return true;
  } catch {
    return false;
  }
}

async function isShallow(runner: GitRunner, cwd: string): Promise<boolean> {
  return (await git(runner, cwd, 'rev-parse', '--is-shallow-repository')) === 'true';
}

/** The commit whose `sfdx-project.json` shows what the merge request started from, fetched if needed. */
async function resolveBaseCommit(mergeRequest: MergeRequestContext, cwd: string, runner: GitRunner): Promise<string> {
  let { baseSha, baseIsBranchTip } = mergeRequest;
  const head = await git(runner, cwd, 'rev-parse', 'HEAD');

  if (mergeRequest.mergeSha === head) {
    // Read from the raw commit: `HEAD^1` doesn't resolve in a shallow clone, which is the default.
    const firstParent = /^parent (?<sha>[0-9a-f]+)$/m.exec(await git(runner, cwd, 'cat-file', '-p', head))?.groups?.sha;
    if (firstParent) {
      baseSha = firstParent;
      baseIsBranchTip = false;
    }
  }

  if (!baseSha) {
    throw new Error('the pipeline does not say which commit the merge request is based on');
  }

  if (baseIsBranchTip) {
    if (await isShallow(runner, cwd)) {
      // Both commits are named so that both histories are completed.
      await git(runner, cwd, 'fetch', '--no-tags', '--unshallow', 'origin', baseSha, head);
    } else if (!(await hasCommit(runner, cwd, baseSha))) {
      await git(runner, cwd, 'fetch', '--no-tags', 'origin', baseSha);
    }
    return git(runner, cwd, 'merge-base', baseSha, head);
  }

  if (!(await hasCommit(runner, cwd, baseSha))) {
    // `--depth` would turn a full clone into a shallow one, so it's only for one that already is.
    const depth = (await isShallow(runner, cwd)) ? ['--depth=1'] : [];
    await git(runner, cwd, 'fetch', '--no-tags', ...depth, 'origin', baseSha);
  }
  return baseSha;
}

/**
 * `sfdx-project.json` as it was before the merge request's changes.
 *
 * @param mergeRequest - From {@link detectMergeRequest}.
 * @param cwd - The directory holding the current `sfdx-project.json`.
 * @param runner - Runs git for this call. Defaults to {@link defaultGitRunner}. A test that fetches a
 * local path passes a runner without the protocol lockdown.
 * @returns The parsed project, or `undefined` when there's nothing to compare with: the file didn't
 * exist yet, or it couldn't be read, which is warned about rather than thrown.
 */
export async function readMergeRequestBaseProject(
  mergeRequest: MergeRequestContext,
  cwd: string = process.cwd(),
  runner: GitRunner = defaultGitRunner,
): Promise<SfdxProject | undefined> {
  try {
    const baseCommit = await resolveBaseCommit(mergeRequest, cwd, runner);
    if (!(await git(runner, cwd, 'ls-tree', '--name-only', baseCommit, '--', SFDX_PROJECT_FILE_NAME))) {
      return undefined;
    }
    const project = JSON.parse(
      await git(runner, cwd, 'show', `${baseCommit}:./${SFDX_PROJECT_FILE_NAME}`),
    ) as SfdxProject;
    if (!Array.isArray(project?.packageDirectories)) {
      throw new Error('it has no packageDirectories array');
    }
    return project;
  } catch (error) {
    logger.warn(
      `Could not read ${SFDX_PROJECT_FILE_NAME} from the merge request's base, so its dependencies are ` +
        `treated as changed: ${(error as Error).message}`,
    );
    return undefined;
  }
}
