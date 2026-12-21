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

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execa } from 'execa';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectMergeRequest, readMergeRequestBaseProject } from '../../src/deploy/mergeRequestBase.js';
import { realGitRunner } from '../happySoup/realGitRunner.js';
import { logger } from '../../src/logger.js';

vi.mock('../../src/logger.js', () => ({ logger: { warn: vi.fn() } }));

// Real repositories: what matters here is how git behaves in the shallow clones CI makes.
describe('mergeRequestBase', { timeout: 60_000 }, () => {
  let root: string;
  let origin: string;
  let beforeProject: string;
  let forkPoint: string;
  let targetTip: string;
  let sourceTip: string;
  let mergeCommit: string;

  const git = async (cwd: string, ...args: string[]): Promise<string> =>
    (await execa('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd })).stdout.trim();

  const project = (core: string): { packageDirectories: unknown[] } => ({
    packageDirectories: [{ path: 'force-app', dependencies: [{ package: `core@${core}` }] }],
  });

  const commit = async (file: string, content: unknown): Promise<string> => {
    await writeFile(path.join(origin, file), JSON.stringify(content));
    await git(origin, 'add', '.');
    await git(origin, 'commit', '-q', '--no-verify', '--no-gpg-sign', '-m', file);
    return git(origin, 'rev-parse', 'HEAD');
  };

  const clone = async (name: string, branch: string, ...args: string[]): Promise<string> => {
    await git(root, 'clone', '-q', '--single-branch', ...args, '-b', branch, pathToFileURL(origin).href, name);
    return path.join(root, name);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'mr-base-'));
    origin = path.join(root, 'origin');
    await mkdir(origin);
    await git(origin, 'init', '-q', '-b', 'main');
    await git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    beforeProject = await commit('first.json', {});
    forkPoint = await commit('sfdx-project.json', project('1.0.0-1'));
    await git(origin, 'checkout', '-q', '-b', 'feature');
    sourceTip = await commit('feature.json', {});
    // The target branch moves on after the merge request branched off.
    await git(origin, 'checkout', '-q', 'main');
    targetTip = await commit('sfdx-project.json', project('2.0.0-1'));
    await git(origin, 'checkout', '-q', '-b', 'merged');
    await git(origin, 'merge', '-q', '--no-ff', '--no-verify', '--no-gpg-sign', '-m', 'merge', 'feature');
    mergeCommit = await git(origin, 'rev-parse', 'HEAD');
  }, 60_000);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('detectMergeRequest', () => {
    // eslint-disable-next-line camelcase -- GitHub's event payload
    const pullRequestEvent = { pull_request: { base: { sha: 'tip' } } };

    const githubEnv = async (event: unknown, ref: string): Promise<NodeJS.ProcessEnv> => {
      const eventPath = path.join(root, 'event.json');
      await writeFile(eventPath, JSON.stringify(event));
      return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_PATH: eventPath, GITHUB_REF: ref, GITHUB_SHA: 'merge' };
    };

    it.each([
      ['the diff base in a GitLab merge request pipeline', '', 'diff'],
      ['the target branch in a GitLab merged results pipeline', 'target', 'target'],
    ])('uses %s', async (_label, targetSha, baseSha) => {
      await expect(
        detectMergeRequest({
          CI_MERGE_REQUEST_IID: '1',
          CI_MERGE_REQUEST_DIFF_BASE_SHA: 'diff',
          CI_MERGE_REQUEST_TARGET_BRANCH_SHA: targetSha,
        }),
      ).resolves.toEqual({ baseSha, baseIsBranchTip: false });
    });

    it('reads the base and merge commit of a GitHub pull request', async () => {
      const env = await githubEnv(pullRequestEvent, 'refs/pull/7/merge');

      await expect(detectMergeRequest(env)).resolves.toEqual({
        baseSha: 'tip',
        mergeSha: 'merge',
        baseIsBranchTip: true,
      });
    });

    it('has no merge commit for a pull_request_target run, which is for the base branch', async () => {
      const env = await githubEnv(pullRequestEvent, 'refs/heads/main');

      await expect(detectMergeRequest(env)).resolves.toEqual({ baseSha: 'tip', baseIsBranchTip: true });
    });

    it('finds none in a push, a GitLab branch pipeline or a local run', async () => {
      await expect(detectMergeRequest(await githubEnv({}, 'refs/heads/main'))).resolves.toBeUndefined();
      await expect(detectMergeRequest({ GITLAB_CI: 'true' })).resolves.toBeUndefined();
      await expect(detectMergeRequest({})).resolves.toBeUndefined();
    });
  });

  describe('readMergeRequestBaseProject', () => {
    it('fetches a GitLab base missing from a shallow clone', async () => {
      const cwd = await clone('gitlab', 'feature', '--depth=1');

      await expect(
        readMergeRequestBaseProject({ baseSha: forkPoint, baseIsBranchTip: false }, cwd, realGitRunner),
      ).resolves.toEqual(project('1.0.0-1'));
    });

    it('fetches a missing base without making a full clone shallow', async () => {
      const cwd = await clone('full', 'feature');

      await expect(
        readMergeRequestBaseProject({ baseSha: targetTip, baseIsBranchTip: false }, cwd, realGitRunner),
      ).resolves.toEqual(project('2.0.0-1'));
      await expect(git(cwd, 'rev-parse', '--is-shallow-repository')).resolves.toBe('false');
    });

    it("uses the first parent of GitHub's merge commit in a shallow clone", async () => {
      const cwd = await clone('merge', 'merged', '--depth=1');

      // The event's base is older than the one that was merged, so only the parent is right.
      await expect(
        readMergeRequestBaseProject(
          { baseSha: forkPoint, mergeSha: mergeCommit, baseIsBranchTip: true },
          cwd,
          realGitRunner,
        ),
      ).resolves.toEqual(project('2.0.0-1'));
    });

    it.each([
      ['shallow', ['--depth=1']],
      ['full', []],
    ])('uses the merge base when the pull request head is checked out in a %s clone', async (name, args) => {
      const cwd = await clone(`head-${name}`, 'feature', ...args);

      await expect(
        readMergeRequestBaseProject(
          { baseSha: targetTip, mergeSha: mergeCommit, baseIsBranchTip: true },
          cwd,
          realGitRunner,
        ),
      ).resolves.toEqual(project('1.0.0-1'));
      await expect(git(cwd, 'rev-parse', 'HEAD')).resolves.toBe(sourceTip);
    });

    it('returns undefined without a warning when the base has no sfdx-project.json', async () => {
      await expect(
        readMergeRequestBaseProject({ baseSha: beforeProject, baseIsBranchTip: false }, origin, realGitRunner),
      ).resolves.toBeUndefined();
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it.each([
      ['does not exist', '1'.repeat(40)],
      ['is not known', undefined],
    ])('warns when the base %s', async (_label, baseSha) => {
      await expect(
        readMergeRequestBaseProject({ baseSha, baseIsBranchTip: false }, origin, realGitRunner),
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('treated as changed'));
    });
  });
});
