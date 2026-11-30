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
  type GitLabClient,
  type GroupMembership,
  type ProjectCreateRefs,
  type TargetResult,
} from '@simplysf/simply-gitlab-core';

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
