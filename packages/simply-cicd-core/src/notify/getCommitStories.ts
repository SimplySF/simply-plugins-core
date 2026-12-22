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

import { execa } from 'execa';
import { resolveAlmProjectKeys } from '@simplysf/simply-core';
import { createAlmProvider, type AlmProvider, type AlmRepositoryRef } from '../alm/index.js';
import { loadCicdSfDevRc } from '../sfConfig.js';
import { logErrorSource } from '../errorSource.js';
import { logger } from '../logger.js';
import { ciRepository, resolveAlmIssueBaseUrl, type AlmLinkSettings } from './almLinks.js';

export type CommitStories = {
  stories: string;
  storiesWithUrl: string;
  /** The range start actually used: the given version, or the one resolved from git tags. */
  previousVersion?: string;
  /** The range end actually used: the given version, or the one resolved from git tags. */
  targetVersion?: string;
};

export type GetCommitStoriesOptions = AlmLinkSettings & {
  debug?: boolean;
  /** The tracker to recognize references for. Defaults to Jira. */
  almProvider?: AlmProvider;
  /**
   * The repository the commits came from, for trackers that keep issues per repository. Defaults to
   * the pipeline's own project (`CI_SERVER_HOST` / `CI_PROJECT_PATH`).
   */
  almRepository?: AlmRepositoryRef;
};

export const NOT_AVAILABLE: CommitStories = { stories: 'N/A', storiesWithUrl: 'N/A' };

/**
 * Hands a commit log to the configured `AlmProvider` to recognize its own reference format, and
 * returns both a plain string and (when a link URL resolves, see `resolveAlmIssueBaseUrl`) an HTML
 * list with hyperlinks. Shared by the local-git (`getCommitStories`) and remote-API
 * (`getRemoteCommitStories`) lookups so the ALM-provider glue isn't duplicated between them.
 */
export function renderIssuesFromCommitLog(
  commitLog: string,
  almProjectKey: string | undefined,
  options?: GetCommitStoriesOptions,
): CommitStories {
  const almProvider = options?.almProvider ?? createAlmProvider('jira');
  const { config } = loadCicdSfDevRc();
  const issues = almProvider.extractIssues(commitLog, resolveAlmProjectKeys(config, almProjectKey));

  if (issues.length === 0) {
    return NOT_AVAILABLE;
  }

  const repository = options?.almRepository ?? ciRepository();
  const baseUrl = resolveAlmIssueBaseUrl(almProvider, options, config, repository);
  const { plain, html } = almProvider.render(issues, baseUrl);
  return { stories: plain, storiesWithUrl: html };
}

/**
 * Retrieves issue references from the commit logs between two tags/commits. Fetches the git
 * history, hands the commit messages to the configured `AlmProvider` to recognize and render its
 * own reference format, and returns both a plain string and (when a link URL resolves) an HTML
 * list with hyperlinks.
 */
export async function getCommitStories(
  previousVersion: string | undefined,
  targetVersion: string | undefined,
  almProjectKey: string | undefined,
  options?: GetCommitStoriesOptions,
): Promise<CommitStories> {
  try {
    await fetchFullHistory(options?.debug);

    const resolvedTargetVersion = isKnownVersion(targetVersion) ? targetVersion : await resolveTargetFromGit();
    const resolvedPreviousVersion = isKnownVersion(previousVersion)
      ? previousVersion
      : await resolvePreviousTagFromGit(resolvedTargetVersion, options?.debug);

    if (!resolvedPreviousVersion || resolvedPreviousVersion === resolvedTargetVersion) {
      return NOT_AVAILABLE;
    }

    const versions = { previousVersion: resolvedPreviousVersion, targetVersion: resolvedTargetVersion };
    const { stdout: commits } = await execa('git', [
      'log',
      '--pretty=oneline',
      `${resolvedPreviousVersion}...${resolvedTargetVersion}`,
    ]);

    if (!commits) {
      return { ...NOT_AVAILABLE, ...versions };
    }

    return { ...renderIssuesFromCommitLog(commits, almProjectKey, options), ...versions };
  } catch (error) {
    logErrorSource(error);
    logger.error(`Error getting commit stories: ${(error as Error).message}`);
    if (options?.debug) {
      logger.error(String(error));
    }
    return NOT_AVAILABLE;
  }
}

/** The first tag `git tag --points-at HEAD` prints, or `undefined` when HEAD is untagged. */
export async function getTagAtHead(): Promise<string | undefined> {
  const { stdout } = await execa('git', ['tag', '--points-at', 'HEAD']);
  const tag = stdout.trim().split(/\r?\n/)[0];
  return tag || undefined;
}

function isKnownVersion(version: string | undefined): version is string {
  return Boolean(version) && version !== 'N/A';
}

/** CI clones are shallow; the tag lookups and log range need the full history. A complete clone rejects `--unshallow`. */
async function fetchFullHistory(debug?: boolean): Promise<void> {
  try {
    await execa('git', ['fetch', '--unshallow', '--prune', '--tags', '--quiet']);
  } catch (error) {
    if (debug) {
      logger.debug(`git fetch --unshallow skipped: ${(error as Error).message}`);
    }
  }
}

async function resolveTargetFromGit(): Promise<string> {
  const tag = await getTagAtHead();
  logger.info(`No target version given; using ${tag ? `git tag ${tag}` : 'HEAD'}.`);
  return tag ?? 'HEAD';
}

/** The nearest tag reachable from the target's parent, i.e. the release before the target. */
async function resolvePreviousTagFromGit(targetVersion: string, debug?: boolean): Promise<string | undefined> {
  try {
    const { stdout } = await execa('git', ['describe', '--tags', '--abbrev=0', `${targetVersion}^`]);
    const tag = stdout.trim();
    if (tag) {
      logger.info(`No previous version given; using git tag ${tag}.`);
      return tag;
    }
  } catch (error) {
    logger.warn(`Could not find a tag before ${targetVersion}: ${(error as Error).message}`);
    if (debug) {
      logErrorSource(error);
      logger.error(String(error));
    }
  }
  return undefined;
}
