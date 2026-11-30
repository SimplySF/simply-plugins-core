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

/* eslint-disable camelcase -- GitLab API field names throughout */

import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitLabClient } from '@simplysf/simply-gitlab-core';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyProjectBaseline,
  assertGroupMembership,
  createProjectFromTemplate,
  gitlabProjectHost,
} from '../src/gitlabProject.js';

let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

const client = (): GitLabClient => new GitLabClient({ url: server.baseUrl, token: 'glpat-0123456789abcdef' });
const noWait = async (): Promise<void> => undefined;

const project = {
  id: 77,
  path_with_namespace: 'platform/apps/billing-app',
  web_url: 'https://gitlab.example.com/platform/apps/billing-app',
  http_url_to_repo: 'https://gitlab.example.com/platform/apps/billing-app.git',
};

/** The namespace and template project resolve to ids, as prepareProjectCreate needs. */
function routeTemplateLookups(): void {
  server.route('/api/v4/namespaces/platform%2Fapps', (_req, res) => respondJson(res, 200, { id: 5 }));
  server.route('/api/v4/projects/platform%2Ftemplates%2Fsfdx', (_req, res) => respondJson(res, 200, { id: 9 }));
}

const refs = {
  name: 'Billing App',
  path: 'billing-app',
  namespace: 'platform/apps',
  templateProject: 'platform/templates/sfdx',
};

describe('createProjectFromTemplate', () => {
  it('creates the project from the template and waits for the import to finish', async () => {
    routeTemplateLookups();
    server.route('/api/v4/projects', (_req, res) => respondJson(res, 201, { ...project, import_status: 'scheduled' }));
    let polls = 0;
    server.route('/api/v4/projects/77', (_req, res) => {
      polls += 1;
      respondJson(res, 200, { ...project, import_status: polls < 2 ? 'started' : 'finished' });
    });
    const seen: string[] = [];

    const created = await createProjectFromTemplate(client(), refs, {
      sleep: noWait,
      onImportPoll: (status) => seen.push(status),
    });

    expect(created).toStrictEqual({
      id: 77,
      pathWithNamespace: 'platform/apps/billing-app',
      webUrl: project.web_url,
      httpUrlToRepo: project.http_url_to_repo,
    });
    expect(seen).toStrictEqual(['scheduled', 'started']);
    const body = JSON.parse(server.requests.find((request) => request.method === 'POST')?.body ?? '{}') as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ name: 'Billing App', path: 'billing-app', namespace_id: 5, template_project_id: 9 });
  });

  it('names the project when the import fails, because it exists by then', async () => {
    routeTemplateLookups();
    server.route('/api/v4/projects', (_req, res) =>
      respondJson(res, 201, { ...project, import_status: 'failed', import_error: 'template is empty' }),
    );

    await expect(createProjectFromTemplate(client(), refs, { sleep: noWait })).rejects.toThrow(
      /could not import the template into platform\/apps\/billing-app .*template is empty\. The project exists/,
    );
  });

  it('gives up after the timeout, naming the project', async () => {
    routeTemplateLookups();
    server.route('/api/v4/projects', (_req, res) => respondJson(res, 201, { ...project, import_status: 'started' }));
    server.route('/api/v4/projects/77', (_req, res) => respondJson(res, 200, { ...project, import_status: 'started' }));

    await expect(
      createProjectFromTemplate(client(), refs, { sleep: noWait, importTimeoutMs: 6000, pollIntervalMs: 2000 }),
    ).rejects.toThrow(/had not finished importing the template into platform\/apps\/billing-app .* after 6 seconds/);
    expect(server.requests.filter((request) => request.url === '/api/v4/projects/77')).toHaveLength(3);
  });
});

describe('assertGroupMembership', () => {
  beforeEach(() => {
    server.route('/api/v4/groups/platform', (_req, res) => respondJson(res, 200, { id: 1, full_path: 'platform' }));
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
  });

  it('returns the membership of an active member', async () => {
    server.route('/api/v4/groups/platform/members/all/7', (_req, res) => respondJson(res, 200, { access_level: 30 }));

    await expect(assertGroupMembership(client(), 'platform')).resolves.toMatchObject({ member: true });
  });

  it('refuses a non-member, saying nothing was created', async () => {
    server.route('/api/v4/groups/platform/members/all/7', (_req, res) => respondJson(res, 404, {}));

    await expect(assertGroupMembership(client(), 'platform')).rejects.toThrow(
      'ada is not a member of the GitLab group platform, so no project was created.',
    );
  });
});

describe('applyProjectBaseline', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(tmpdir(), 'baseline-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('returns a planning failure instead of throwing it', async () => {
    const config = path.join(dir, 'gitlab.json');
    await fs.writeFile(config, JSON.stringify({ version: 1, project: { settings: { merge_method: 'ff' } } }));
    // No routes: reading the project's current settings fails.

    const result = await applyProjectBaseline(
      client(),
      { id: 77, pathWithNamespace: 'platform/apps/billing-app' },
      config,
    );

    expect(result).toMatchObject({ path: 'platform/apps/billing-app', kind: 'project', applied: 0 });
    expect(result.error).toBeDefined();
  });

  it('applies the baseline’s settings to the project', async () => {
    const config = path.join(dir, 'gitlab.json');
    await fs.writeFile(config, JSON.stringify({ version: 1, project: { settings: { merge_method: 'ff' } } }));
    server.route('/api/v4/projects/platform%2Fapps%2Fbilling-app', (req, res) =>
      respondJson(res, 200, req.method === 'PUT' ? { merge_method: 'ff' } : { merge_method: 'merge' }),
    );

    const result = await applyProjectBaseline(
      client(),
      { id: 77, pathWithNamespace: 'platform/apps/billing-app' },
      config,
    );

    expect(result).toMatchObject({ applied: 1 });
    expect(result.error).toBeUndefined();
    const put = server.requests.find((request) => request.method === 'PUT');
    expect(JSON.parse(put?.body ?? '{}')).toStrictEqual({ merge_method: 'ff' });
  });
});

describe('gitlabProjectHost', () => {
  const config = (): { url: string; token: string } => ({ url: server.baseUrl, token: 'glpat-0123456789abcdef' });

  it('records a self-managed host, and leaves gitlab.com out as the default', () => {
    expect(gitlabProjectHost({ gitlab: config() }).host).toBe(new URL(server.baseUrl).host);
    expect(gitlabProjectHost({ gitlab: { url: 'https://gitlab.com', token: 't' } }).host).toBeUndefined();
    expect(gitlabProjectHost({ gitlab: config() }).kind).toBe('gitlab');
  });

  it('authenticates git as oauth2, or as gitlab-ci-token for a CI job token', () => {
    expect(gitlabProjectHost({ gitlab: config() }).gitCredential.username).toBe('oauth2');
    expect(gitlabProjectHost({ gitlab: { ...config(), tokenKind: 'job' } }).gitCredential.username).toBe(
      'gitlab-ci-token',
    );
  });

  it('creates from a template, passing the template group, and maps the project', async () => {
    routeTemplateLookups();
    server.route('/api/v4/groups/platform%2Ftemplates', (_req, res) => respondJson(res, 200, { id: 3 }));
    server.route('/api/v4/projects', (_req, res) => respondJson(res, 201, { ...project, import_status: 'finished' }));
    const host = gitlabProjectHost({ gitlab: config(), templateGroup: 'platform/templates' });

    const hosted = await host.createFromTemplate({ ...refs, template: refs.templateProject });

    expect(hosted).toStrictEqual({
      key: '77',
      pathWithNamespace: project.path_with_namespace,
      webUrl: project.web_url,
      cloneUrl: project.http_url_to_repo,
    });
    const body = JSON.parse(server.requests.find((request) => request.method === 'POST')?.body ?? '{}') as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({ template_project_id: 9, group_with_project_templates_id: 3 });
  });

  it('has a configure step only when it was given a baseline', async () => {
    expect('configure' in gitlabProjectHost({ gitlab: config() })).toBe(false);

    const dir = await fs.mkdtemp(path.join(tmpdir(), 'host-baseline-'));
    try {
      const baseline = path.join(dir, 'gitlab.json');
      await fs.writeFile(baseline, JSON.stringify({ version: 1, project: { settings: { merge_method: 'ff' } } }));
      server.route('/api/v4/projects/platform%2Fapps%2Fbilling-app', (req, res) =>
        respondJson(res, 200, req.method === 'PUT' ? { merge_method: 'ff' } : { merge_method: 'merge' }),
      );
      const host = gitlabProjectHost({ gitlab: config(), baselineConfigPath: baseline });

      const result = await host.configure!({
        key: '77',
        pathWithNamespace: 'platform/apps/billing-app',
        webUrl: project.web_url,
        cloneUrl: project.http_url_to_repo,
      });

      expect(result).toStrictEqual({ applied: 1, error: undefined, failedSection: undefined });
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('describes a membership by its access level', async () => {
    server.route('/api/v4/groups/platform', (_req, res) => respondJson(res, 200, { id: 1, full_path: 'platform' }));
    server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
    server.route('/api/v4/groups/platform/members/all/7', (_req, res) => respondJson(res, 200, { access_level: 40 }));

    await expect(gitlabProjectHost({ gitlab: config() }).assertMembership!('platform')).resolves.toBe('Maintainer');
  });
});
