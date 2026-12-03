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

import { GitLabClient, HttpError } from '@simplysf/simply-gitlab-core';
import { trimTrailingSlashes } from './urls.js';
import type {
  VcsBranch,
  VcsCiContext,
  VcsCommit,
  VcsCommitLogEntry,
  VcsMergeability,
  VcsMergeOptions,
  VcsMergeRequest,
  VcsMergeRequestOptions,
  VcsMergeRequestState,
  VcsMergeResult,
  VcsProject,
  VcsProjectRef,
  VcsProjectVariable,
  VcsProvider,
  VcsRelease,
  VcsReleaseInput,
  VcsProviderOptions,
  VcsTerminology,
} from './types.js';

type GitLabProjectResponse = {
  id: number;
  name: string;
  path_with_namespace: string;
  default_branch?: string;
  archived?: boolean;
  empty_repo?: boolean;
  forked_from_project?: unknown;
  fork?: boolean;
};

type GitLabMergeRequestResponse = {
  id: number;
  iid: number;
  title: string;
  description?: string;
  source_branch: string;
  target_branch: string;
  web_url?: string;
  state?: string;
  draft?: boolean;
  work_in_progress?: boolean;
  sha?: string;
  detailed_merge_status?: string;
  merge_commit_sha?: string | null;
  squash_commit_sha?: string | null;
};

type GitLabProjectVariableResponse = {
  key: string;
  value: string;
};

type GitLabReleaseResponse = {
  tag_name: string;
  name: string;
  _links?: { self?: string };
};

type GitLabCommitResponse = {
  id: string;
  message: string;
};

type GitLabCompareResponse = {
  commits: GitLabCommitResponse[];
};

function normalizeProject(project: GitLabProjectResponse): VcsProject {
  return {
    id: project.id,
    key: String(project.id),
    name: project.name,
    pathWithNamespace: project.path_with_namespace,
    defaultBranch: project.default_branch,
    archived: Boolean(project.archived),
    empty: Boolean(project.empty_repo),
    isFork: Boolean(project.forked_from_project) || project.fork === true,
    raw: project,
  };
}

function normalizeMergeRequest(mergeRequest: GitLabMergeRequestResponse): VcsMergeRequest {
  return {
    id: mergeRequest.id,
    iid: mergeRequest.iid,
    title: mergeRequest.title,
    description: mergeRequest.description,
    sourceBranch: mergeRequest.source_branch,
    targetBranch: mergeRequest.target_branch,
    webUrl: mergeRequest.web_url,
    state: normalizeMergeRequestState(mergeRequest.state),
    draft: mergeRequest.draft ?? mergeRequest.work_in_progress,
    headSha: mergeRequest.sha,
    raw: mergeRequest,
  };
}

/** GitLab's merge request states. A `locked` one is mid-merge, so it still reads as open. */
const MERGE_REQUEST_STATES: Readonly<Record<string, VcsMergeRequestState>> = {
  opened: 'open',
  locked: 'open',
  merged: 'merged',
  closed: 'closed',
};

const normalizeMergeRequestState = (state: string | undefined): VcsMergeRequestState | undefined =>
  state === undefined ? undefined : MERGE_REQUEST_STATES[state];

/** What GitLab's `detailed_merge_status` means for whether, and why not, it can merge. */
function mergeabilityFromStatus(status: string | undefined): VcsMergeability {
  const detail = status ?? 'unknown';
  switch (status) {
    case 'mergeable':
      return { state: 'mergeable', detail };
    // Still being worked out after a push, or waiting on something that will finish by itself.
    case undefined:
    case 'unchecked':
    case 'checking':
    case 'preparing':
    case 'approvals_syncing':
    case 'ci_still_running':
      return { state: 'checking', detail };
    case 'not_approved':
    case 'requested_changes':
      return { state: 'blocked', reason: 'approvals', detail };
    case 'ci_must_pass':
    case 'external_status_checks':
      return { state: 'blocked', reason: 'checks', detail };
    case 'conflict':
    case 'need_rebase':
      return { state: 'blocked', reason: 'conflict', detail };
    case 'discussions_not_resolved':
      return { state: 'blocked', reason: 'discussions', detail };
    case 'draft_status':
      return { state: 'blocked', reason: 'draft', detail };
    default:
      return { state: 'blocked', reason: 'other', detail };
  }
}

/** The title prefixes GitLab reads as "this is a draft". */
const DRAFT_TITLE_PREFIX = /^\s*(?:\[draft\]|\(draft\)|draft:|draft\s+-)\s*/i;

function normalizeRelease(release: GitLabReleaseResponse): VcsRelease {
  // eslint-disable-next-line no-underscore-dangle -- GitLab API field name
  return { tagName: release.tag_name, name: release.name, webUrl: release._links?.self, raw: release };
}

/**
 * The client addresses a project by numeric ID or full path and encodes it itself, so a ref is
 * passed through unencoded.
 */
function projectRef(project: VcsProjectRef): string | number {
  return typeof project === 'object' ? project.key : project;
}

/** GitLab serves its whole REST API from this path under the instance URL. */
const API_PATH = '/api/v4';

/**
 * The instance URL behind an explicit API URL. `GitLabClient` takes the instance and appends the
 * API path itself, so an API URL that does not end in it cannot be represented: every request
 * would 404. Refused up front rather than failing on the first call.
 */
function instanceUrlFromApiUrl(apiUrl: string): string {
  const trimmed = trimTrailingSlashes(apiUrl);
  if (!trimmed.endsWith(API_PATH)) {
    throw new Error(`GitLab API URL must end in ${API_PATH}, got ${apiUrl}.`);
  }
  return trimmed.slice(0, -API_PATH.length);
}

/** Paging limit for listings that must be complete; the client still stops at its page cap. */
const EVERYTHING = Number.MAX_SAFE_INTEGER;

const isStatus = (error: unknown, status: number): boolean => error instanceof HttpError && error.status === status;

/**
 * Waits before each retry of a default-branch change GitLab rejected because it hasn't seen the
 * branch yet. GitLab refreshes its cached branch list in a background job after a push, so a
 * branch pushed a moment ago can be missing for a few seconds. These add up to 15 seconds.
 */
const DEFAULT_BRANCH_RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 7500];

/** GitLab's 400 body for a `default_branch` it can't find: `Could not change HEAD: branch 'x' does not exist`. */
const UNKNOWN_BRANCH_MESSAGE = /Could not change HEAD: branch .* does not exist/s;

const isUnknownBranchError = (error: unknown): boolean =>
  isStatus(error, 400) && UNKNOWN_BRANCH_MESSAGE.test(JSON.stringify((error as HttpError).body ?? ''));

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * A `VcsProvider` implementation for GitLab. HTTP, retries, timeouts, paging, and typed errors are
 * `@simplysf/simply-gitlab-core`'s `GitLabClient`; this class maps GitLab's payloads onto the
 * provider-neutral types. See docs/design/0066-gitlab-provider-on-simply-gitlab-core.md.
 */
export class GitLabProvider implements VcsProvider {
  /** Used when no `--vcs-host` is supplied, so selecting a provider is enough to reach its SaaS instance. */
  public static readonly defaultHost = 'gitlab.com';

  public readonly kind = 'gitlab' as const;

  public readonly terminology: VcsTerminology = {
    changeRequest: 'merge request',
    changeRequestShort: 'MR',
    projectVariable: 'GitLab CI/CD variable',
  };

  public readonly host: string;

  public readonly apiUrl: string;
  private readonly client: GitLabClient;

  public constructor(options: VcsProviderOptions) {
    const { host, token, apiUrl, tokenKind } = options;
    if (!token) {
      throw new Error('GitLab access token is required.');
    }
    const url = apiUrl === undefined ? `https://${host ?? GitLabProvider.defaultHost}` : instanceUrlFromApiUrl(apiUrl);
    this.apiUrl = `${url}${API_PATH}`;
    // When only an API URL is supplied (the dependabot path), recover the host from it so the
    // remote-URL builders stay usable.
    this.host = host ?? new URL(url).host;
    this.client = new GitLabClient({ url, token, tokenKind: tokenKind ?? 'personal' });
  }

  // eslint-disable-next-line class-methods-use-this -- part of the VcsProvider instance contract; GitLab's CI variables are process-global
  public getCiContext(): VcsCiContext {
    return {
      projectPath: process.env.CI_PROJECT_PATH,
      projectId: process.env.CI_PROJECT_ID,
    };
  }

  /**
   * Every project in the group and its subgroups, archived ones and ones other groups have shared in
   * included, in GitLab's full project view, which is the one that carries `archived`, `empty_repo`,
   * and the fork fields.
   */
  public async listProjects(groupId: string | number): Promise<VcsProject[]> {
    const result = await this.client.listGroupProjects(groupId, EVERYTHING, {
      simple: false,
      includeArchived: true,
      includeShared: true,
    });
    if (!result.complete) {
      // A partial list here would be acted on as if it were the whole group.
      throw new Error(
        `Group ${groupId} has more projects than GitLab will page through in one listing (${result.items.length} read).`,
      );
    }
    return (result.items as GitLabProjectResponse[]).map(normalizeProject);
  }

  public async getFileContent(project: VcsProjectRef, filePath: string, ref: string): Promise<string> {
    return this.client.getRawFile(projectRef(project), filePath, { ref });
  }

  public async compareRefs(project: VcsProjectRef, from: string, to: string): Promise<VcsCommitLogEntry[]> {
    const response = (await this.client.compare(projectRef(project), from, to)) as GitLabCompareResponse;
    return (response.commits ?? []).map((commit) => ({ sha: commit.id, message: commit.message, raw: commit }));
  }

  public async branchExists(project: VcsProjectRef, branchName: string): Promise<boolean> {
    try {
      await this.client.getBranch(projectRef(project), branchName);
      return true;
    } catch (error) {
      if (isStatus(error, 404)) {
        return false;
      }
      throw error;
    }
  }

  public async createBranch(project: VcsProjectRef, branchName: string, ref: string): Promise<VcsBranch> {
    const raw = await this.client.createBranch(projectRef(project), branchName, ref);
    return { name: branchName, raw };
  }

  /**
   * Not resent after a failure that may have reached GitLab: a commit has no natural key, so a
   * resend could make a second one. Such a failure carries `maybeApplied: true`.
   */
  public async commitFile(
    project: VcsProjectRef,
    branchName: string,
    commitMessage: string,
    filePath: string,
    content: string,
  ): Promise<VcsCommit> {
    /* eslint-disable camelcase -- GitLab API field names */
    const raw = (await this.client.createCommit(projectRef(project), {
      branch: branchName,
      commit_message: commitMessage,
      actions: [{ action: 'update', file_path: filePath, content }],
    })) as { id?: string };
    /* eslint-enable camelcase */
    return { id: raw.id, raw };
  }

  public async findOpenMergeRequest(
    project: VcsProjectRef,
    sourceBranch: string,
    targetBranch: string,
  ): Promise<VcsMergeRequest | undefined> {
    const result = await this.client.listMergeRequests(
      projectRef(project),
      { state: 'opened', sourceBranch, targetBranch },
      1,
    );
    const [first] = result.items as GitLabMergeRequestResponse[];
    return first === undefined ? undefined : normalizeMergeRequest(first);
  }

  public async createMergeRequest(
    project: VcsProjectRef,
    sourceBranch: string,
    targetBranch: string,
    title: string,
    description: string,
    labels?: string[],
    options: VcsMergeRequestOptions = {},
  ): Promise<VcsMergeRequest> {
    // GitLab has no draft field on create: a `Draft:` title prefix is what marks one.
    const draftTitle = options.draft && !/^(draft:|\[draft\])/i.test(title) ? `Draft: ${title}` : title;
    /* eslint-disable camelcase -- GitLab API field names */
    const body: Record<string, unknown> = {
      source_branch: sourceBranch,
      target_branch: targetBranch,
      title: draftTitle,
      description,
      remove_source_branch: options.removeSourceBranch ?? true,
    };
    /* eslint-enable camelcase */
    if (labels?.length) {
      body.labels = labels.join(',');
    }
    return normalizeMergeRequest(
      (await this.client.createMergeRequest(projectRef(project), body)) as GitLabMergeRequestResponse,
    );
  }

  public async updateMergeRequest(
    project: VcsProjectRef,
    mergeRequest: VcsMergeRequest,
    title: string,
    description: string,
    labels?: string[],
  ): Promise<VcsMergeRequest> {
    // GitLab's per-merge-request endpoints take the project-scoped `iid`, not the global `id`.
    const body: Record<string, unknown> = { title, description };
    if (labels?.length) {
      body.labels = labels.join(',');
    }
    return normalizeMergeRequest(
      (await this.client.updateMergeRequest(projectRef(project), mergeRequest.iid, body)) as GitLabMergeRequestResponse,
    );
  }

  public async getMergeRequest(project: VcsProjectRef, iid: number): Promise<VcsMergeRequest> {
    return normalizeMergeRequest(
      (await this.client.getMergeRequest(projectRef(project), iid)) as GitLabMergeRequestResponse,
    );
  }

  public async findMergeRequests(
    project: VcsProjectRef,
    sourceBranch: string,
    targetBranch: string,
    state: 'open' | 'merged',
  ): Promise<VcsMergeRequest[]> {
    const result = await this.client.listMergeRequests(projectRef(project), {
      state: state === 'open' ? 'opened' : 'merged',
      sourceBranch,
      targetBranch,
      orderBy: 'created_at',
      sort: 'desc',
    });
    return (result.items as GitLabMergeRequestResponse[]).map(normalizeMergeRequest);
  }

  public async getMergeability(project: VcsProjectRef, mergeRequest: VcsMergeRequest): Promise<VcsMergeability> {
    // Asking for a recheck makes GitLab work the status out again, instead of returning a stale one.
    const response = (await this.client.getMergeRequest(projectRef(project), mergeRequest.iid, {
      recheckMergeStatus: true,
    })) as GitLabMergeRequestResponse;
    return mergeabilityFromStatus(response.detailed_merge_status);
  }

  public async markMergeRequestReady(project: VcsProjectRef, mergeRequest: VcsMergeRequest): Promise<VcsMergeRequest> {
    // GitLab has no draft field on update either: dropping the title prefix is what marks it ready.
    const title = mergeRequest.title.replace(DRAFT_TITLE_PREFIX, '');
    return normalizeMergeRequest(
      (await this.client.updateMergeRequest(projectRef(project), mergeRequest.iid, {
        title,
      })) as GitLabMergeRequestResponse,
    );
  }

  public async mergeMergeRequest(
    project: VcsProjectRef,
    mergeRequest: VcsMergeRequest,
    options: VcsMergeOptions = {},
  ): Promise<VcsMergeResult> {
    /* eslint-disable camelcase -- GitLab API field names */
    const body: Record<string, unknown> = { squash: options.squash ?? false };
    if (options.sha) {
      body.sha = options.sha;
    }
    if (options.removeSourceBranch !== undefined) {
      body.should_remove_source_branch = options.removeSourceBranch;
    }
    /* eslint-enable camelcase */
    const raw = (await this.client.mergeMergeRequest(
      projectRef(project),
      mergeRequest.iid,
      body,
    )) as GitLabMergeRequestResponse;
    return { mergeCommitSha: raw.merge_commit_sha ?? raw.squash_commit_sha ?? undefined, raw };
  }

  public async deleteBranch(project: VcsProjectRef, branchName: string): Promise<void> {
    try {
      await this.client.deleteBranch(projectRef(project), branchName);
    } catch (error) {
      if (isStatus(error, 404)) {
        return;
      }
      throw error;
    }
  }

  public async getProjectVariables(project: VcsProjectRef): Promise<VcsProjectVariable[]> {
    try {
      const result = await this.client.listVariables(projectRef(project), EVERYTHING);
      return (result.items as GitLabProjectVariableResponse[]).map((variable) => ({
        key: variable.key,
        value: variable.value,
        raw: variable,
      }));
    } catch {
      // If we don't have permission to read variables, treat it as "no variables".
      return [];
    }
  }

  public async findRelease(project: VcsProjectRef, tagName: string): Promise<VcsRelease | undefined> {
    try {
      return normalizeRelease((await this.client.getRelease(projectRef(project), tagName)) as GitLabReleaseResponse);
    } catch (error) {
      if (isStatus(error, 404)) {
        return undefined;
      }
      throw error;
    }
  }

  public async createRelease(project: VcsProjectRef, release: VcsReleaseInput): Promise<VcsRelease> {
    /* eslint-disable camelcase -- GitLab API field names */
    const body: Record<string, unknown> = { tag_name: release.tagName, name: release.name };
    /* eslint-enable camelcase */
    if (release.description !== undefined) {
      body.description = release.description;
    }
    return normalizeRelease((await this.client.createRelease(projectRef(project), body)) as GitLabReleaseResponse);
  }

  /**
   * Makes `branchName` the project's default branch. A branch pushed just before this call may not
   * be in GitLab's branch cache yet, so a "branch does not exist" rejection is retried for up to 15
   * seconds before it is thrown. Any other error is thrown straight away.
   */
  public async setDefaultBranch(project: VcsProjectRef, branchName: string): Promise<void> {
    // eslint-disable-next-line camelcase -- GitLab API field name
    const body = { default_branch: branchName };
    for (const delay of DEFAULT_BRANCH_RETRY_DELAYS_MS) {
      try {
        // eslint-disable-next-line no-await-in-loop -- each attempt must finish before deciding to retry
        await this.client.updateProject(projectRef(project), body);
        return;
      } catch (error) {
        if (!isUnknownBranchError(error)) {
          throw error;
        }
      }
      // eslint-disable-next-line no-await-in-loop -- the wait is the point
      await sleep(delay);
    }
    await this.client.updateProject(projectRef(project), body);
  }

  // eslint-disable-next-line class-methods-use-this -- part of the VcsProvider instance contract; the path scheme needs no instance state
  public buildChangeRequestUrl(projectUrl: string, changeRequestIid: string | number): string {
    return `${trimTrailingSlashes(projectUrl)}/-/merge_requests/${changeRequestIid}`;
  }

  public buildAuthenticatedRemoteUrl(token: string, projectPath: string): string {
    return `https://oauth2:${token}@${this.host}/${projectPath}.git`;
  }

  public buildCiCloneUrl(ciJobToken: string, projectPath: string): string {
    return `https://gitlab-ci-token:${ciJobToken}@${this.host}/${projectPath}.git`;
  }
}
