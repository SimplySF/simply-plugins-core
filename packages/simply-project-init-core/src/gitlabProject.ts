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

import {
  applyTarget,
  checkGroupMembership,
  effectiveProject,
  loadBaselineConfig,
  planProject,
  prepareProjectCreate,
  GitLabClient,
  type GitLabConfig,
  type GroupMembership,
  type ProjectCreateRefs,
  type TargetResult,
} from '@simplysf/simply-gitlab-core';
import type { HostConfigurationResult, HostedProject, ProjectHost } from './projectHost.js';

/** The parts of a GitLab project this package uses after creating it. */
export type CreatedProject = {
  id: number;
  pathWithNamespace: string;
  webUrl: string;
  /** What `git clone` takes. */
  httpUrlToRepo: string;
};

type ProjectPayload = {
  id?: number;
  path_with_namespace?: string;
  web_url?: string;
  http_url_to_repo?: string;
  import_status?: string;
  import_error?: string | null;
};

function toCreatedProject(payload: ProjectPayload): CreatedProject {
  if (typeof payload.id !== 'number' || payload.http_url_to_repo === undefined) {
    throw new Error('GitLab answered the project create without an id or a clone URL.');
  }
  return {
    id: payload.id,
    pathWithNamespace: payload.path_with_namespace ?? String(payload.id),
    webUrl: payload.web_url ?? '',
    httpUrlToRepo: payload.http_url_to_repo,
  };
}

/**
 * Refuses to go on unless the token's user is an active member of `group`, inherited membership
 * included. Uses simply-gitlab-core's `checkGroupMembership`, so "member" means here exactly what it
 * means for `simply gitlab group member check`.
 */
export async function assertGroupMembership(client: GitLabClient, group: string | number): Promise<GroupMembership> {
  const membership = await checkGroupMembership(client, group);
  if (!membership.member) {
    const who = membership.user.username ?? `user ${membership.user.id}`;
    const state = membership.state !== undefined && membership.state !== 'active' ? ` (${membership.state})` : '';
    throw new Error(
      `${who} is not a member of the GitLab group ${membership.group}${state}, so no project was created.`,
    );
  }
  return membership;
}

export type CreateProjectFromTemplateOptions = {
  /** How long to wait for GitLab to import the template. Defaults to 120 seconds. */
  importTimeoutMs?: number;
  /** How often to ask. Defaults to 2 seconds. */
  pollIntervalMs?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
  onImportPoll?: (status: string, elapsedMs: number) => void;
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Creates a GitLab project from a template and waits until GitLab has finished importing it.
 * GitLab answers the create as soon as the project exists and imports the template in the
 * background, so cloning straight away would clone an empty repository.
 *
 * A failed or timed-out import throws an error that names the project, which by then exists.
 */
export async function createProjectFromTemplate(
  client: GitLabClient,
  refs: ProjectCreateRefs,
  options: CreateProjectFromTemplateOptions = {},
): Promise<CreatedProject> {
  const body = await prepareProjectCreate(client, refs);
  let payload = (await client.createProject(body)) as ProjectPayload;
  const created = toCreatedProject(payload);

  const timeoutMs = options.importTimeoutMs ?? 120_000;
  const intervalMs = options.pollIntervalMs ?? 2000;
  const sleep = options.sleep ?? defaultSleep;
  let elapsedMs = 0;

  /* Polling is sequential by nature: each read decides whether there is a next one. */
  /* eslint-disable no-await-in-loop */
  while (
    payload.import_status !== undefined &&
    payload.import_status !== 'finished' &&
    payload.import_status !== 'none'
  ) {
    if (payload.import_status === 'failed') {
      throw new Error(
        `GitLab could not import the template into ${created.pathWithNamespace} (${created.webUrl}): ` +
          `${payload.import_error ?? 'no reason given'}. The project exists; delete it or import into it by hand.`,
      );
    }
    if (elapsedMs >= timeoutMs) {
      throw new Error(
        `GitLab had not finished importing the template into ${created.pathWithNamespace} (${created.webUrl}) ` +
          `after ${Math.round(timeoutMs / 1000)} seconds. The project exists; check its import status before going on.`,
      );
    }
    options.onImportPoll?.(payload.import_status, elapsedMs);
    await sleep(intervalMs);
    elapsedMs += intervalMs;
    payload = (await client.getProject(created.id)) as ProjectPayload;
  }
  /* eslint-enable no-await-in-loop */

  return toCreatedProject({
    ...payload,
    id: created.id,
    // eslint-disable-next-line camelcase -- GitLab API field name
    http_url_to_repo: payload.http_url_to_repo ?? created.httpUrlToRepo,
  });
}

/**
 * Holds the new project to a configuration baseline (simply-gitlab's `gitlab config apply`), for the
 * settings the baseline names for it. A failure part-way is returned in the result, with the section
 * that stopped it, rather than thrown: the project is usable, and `simply gitlab config plan` shows
 * what is left.
 */
export async function applyProjectBaseline(
  client: GitLabClient,
  project: Pick<CreatedProject, 'id' | 'pathWithNamespace'>,
  baselineConfigPath: string,
): Promise<TargetResult> {
  const config = loadBaselineConfig(baselineConfigPath);
  const desired = effectiveProject(config, project.pathWithNamespace);
  const plan = await planProject(client, { path: project.pathWithNamespace, id: project.id }, desired);
  if (plan.error !== undefined) {
    return { path: project.pathWithNamespace, kind: 'project', applied: 0, error: plan.error };
  }
  return applyTarget(client, plan);
}

export type GitLabProjectHostOptions = {
  /** Resolved by the caller, e.g. with simply-gitlab-core's `resolveGitLabConfig`. */
  gitlab: GitLabConfig;
  /** The group whose custom project templates `template` is looked up in, when it isn't an id or full path. */
  templateGroup?: string | number;
  /** A simply-gitlab configuration baseline to hold each new project to. */
  baselineConfigPath?: string;
  /** How long to wait for GitLab to import the template. Defaults to 120 seconds. */
  importTimeoutMs?: number;
  /** How often to ask. Defaults to 2 seconds. */
  importPollIntervalMs?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
  /** For tests; built from `gitlab` otherwise. */
  client?: GitLabClient;
};

/**
 * GitLab as a {@link ProjectHost}: creates the project from a GitLab project template and waits for
 * GitLab's background import, checks group membership the way `simply gitlab group member check`
 * does, authenticates git as `oauth2` (or `gitlab-ci-token` for a CI job token), and, when given a
 * baseline, holds the new project to it.
 */
export function gitlabProjectHost(options: GitLabProjectHostOptions): ProjectHost {
  const config = options.gitlab;
  const client = options.client ?? new GitLabClient(config);
  const { host } = new URL(config.url);

  return {
    kind: 'gitlab',
    // gitlab.com is the provider's default host, so it isn't recorded.
    host: host.toLowerCase() === 'gitlab.com' ? undefined : host,
    gitCredential: {
      username: config.tokenKind === 'job' ? 'gitlab-ci-token' : 'oauth2',
      token: config.token,
    },

    async assertMembership(group: string): Promise<string | undefined> {
      const membership = await assertGroupMembership(client, group);
      return membership.accessLevelName;
    },

    async createFromTemplate(request, onWait): Promise<HostedProject> {
      const created = await createProjectFromTemplate(
        client,
        {
          name: request.name,
          path: request.path,
          namespace: request.namespace,
          templateProject: request.template,
          templateGroup: options.templateGroup,
          visibility: request.visibility,
          description: request.description,
        },
        {
          importTimeoutMs: options.importTimeoutMs,
          pollIntervalMs: options.importPollIntervalMs,
          sleep: options.sleep,
          onImportPoll: onWait === undefined ? undefined : (status): void => onWait(`template import ${status}`),
        },
      );
      return {
        key: String(created.id),
        pathWithNamespace: created.pathWithNamespace,
        webUrl: created.webUrl,
        cloneUrl: created.httpUrlToRepo,
      };
    },

    ...(options.baselineConfigPath === undefined
      ? {}
      : {
          async configure(project: HostedProject): Promise<HostConfigurationResult> {
            const result = await applyProjectBaseline(
              client,
              { id: Number(project.key), pathWithNamespace: project.pathWithNamespace },
              options.baselineConfigPath!,
            );
            return { applied: result.applied, error: result.error, failedSection: result.failedSection };
          },
        }),
  };
}
