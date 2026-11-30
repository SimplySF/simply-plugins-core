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
import type { Connection, SfProject } from '@salesforce/core';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitRunner } from '../src/git.js';
import {
  initProject,
  InitProjectError,
  type InitProgressEvent,
  type InitProjectDependencies,
  type InitProjectOptions,
} from '../src/initProject.js';
import { gitlabProjectHost } from '../src/gitlabProject.js';
import type { ProjectHost } from '../src/projectHost.js';

const TOKEN = 'glpat-0123456789abcdef';

let server: TestServer;
let work: string;
let gitCalls: string[][];

const project = {
  id: 77,
  path_with_namespace: 'platform/apps/billing-app',
  web_url: 'https://gitlab.example.com/platform/apps/billing-app',
  http_url_to_repo: 'https://gitlab.example.com/platform/apps/billing-app.git',
};

/** "Clones" by writing the template's files into the target directory; answers the rest. */
const git: GitRunner = async (args) => {
  gitCalls.push(args);
  if (args[0] === 'clone') {
    const target = args[3];
    await fs.mkdir(path.join(target, 'sfdx-source', 'ref2gp'), { recursive: true });
    await fs.writeFile(path.join(target, 'sfdx-project.json'), '{ "path": "sfdx-source/ref2gp" }\n');
    await fs.writeFile(path.join(target, '.sfdevrc.json'), '{ "gitlabProjectId": "GITLAB_PROJECT_ID" }\n');
  }
  if (args[0] === 'status') return ' M sfdx-project.json';
  if (args[0] === 'rev-parse') return `sha${gitCalls.length}`;
  return '';
};

function routeGitLab(): void {
  server.route('/api/v4/namespaces/platform%2Fapps', (_req, res) => respondJson(res, 200, { id: 5 }));
  server.route('/api/v4/projects/platform%2Ftemplates%2Fsfdx', (_req, res) => respondJson(res, 200, { id: 9 }));
  server.route('/api/v4/projects', (_req, res) => respondJson(res, 201, { ...project, import_status: 'finished' }));
  server.route('/api/v4/groups/platform', (_req, res) => respondJson(res, 200, { id: 1, full_path: 'platform' }));
  server.route('/api/v4/user', (_req, res) => respondJson(res, 200, { id: 7, username: 'ada' }));
  server.route('/api/v4/groups/platform/members/all/7', (_req, res) => respondJson(res, 200, { access_level: 30 }));
}

function options(extra: Partial<InitProjectOptions> = {}): InitProjectOptions {
  return {
    host: gitlabProjectHost({ gitlab: { url: server.baseUrl, token: TOKEN } }),
    project: {
      name: 'Billing App',
      path: 'billing-app',
      namespace: 'platform/apps',
      template: 'platform/templates/sfdx',
    },
    targetDir: path.join(work, 'billing-app'),
    customization: {
      renames: [{ from: 'sfdx-source/ref2gp', to: 'sfdx-source/mypf' }],
      replacements: [{ path: 'sfdx-project.json', search: 'ref2gp', replace: 'mypf' }],
    },
    commitMessage: 'chore: set up billing-app',
    git,
    ...extra,
  };
}

const sfProject = {} as SfProject;
const devHub = {} as Connection;

function packageDependencies(): InitProjectDependencies {
  return {
    resolveProject: vi.fn(async () => sfProject),
    updatePackageDependencies: vi.fn(async () => [
      { packageDirectory: 'sfdx-source/mypf', changes: [{ oldAlias: 'a', newAlias: 'b', changed: true }] },
    ]),
    registerUnlockedPackage: vi.fn(async () => ({
      packageId: '0Ho000000000001AAA',
      alias: 'billing-app',
      packageDirectoryUpdate: 'none' as const,
    })),
  };
}

beforeEach(async () => {
  server = await startTestServer();
  work = await fs.mkdtemp(path.join(tmpdir(), 'init-project-'));
  gitCalls = [];
});

afterEach(async () => {
  await server.close();
  await fs.rm(work, { recursive: true, force: true });
});

describe('initProject', () => {
  it('runs every step in order and returns what each did', async () => {
    routeGitLab();
    const deps = packageDependencies();
    const events: InitProgressEvent[] = [];

    const result = await initProject(
      options({
        membershipGroup: 'platform',
        package: { devHub, name: 'billing-app', path: 'sfdx-source/mypf', updateDependencies: 'released' },
        onProgress: (event) => events.push(event),
      }),
      deps,
    );

    expect(
      events
        .filter((event) => event.status !== 'started' || event.detail === undefined)
        .map((e) => `${e.step}:${e.status}`),
    ).toStrictEqual([
      'membership:started',
      'membership:done',
      'create:started',
      'create:done',
      'clone:started',
      'clone:done',
      'customize:started',
      'customize:done',
      'sfdevrc:started',
      'sfdevrc:done',
      'push:started',
      'push:done',
      'configure:skipped',
      'dependencies:started',
      'dependencies:done',
      'package:started',
      'package:done',
      'push-package:started',
      'push-package:done',
    ]);
    expect(result.project).toStrictEqual({
      key: '77',
      pathWithNamespace: 'platform/apps/billing-app',
      webUrl: project.web_url,
      cloneUrl: project.http_url_to_repo,
    });
    expect(result.membership).toBe('Developer');
    expect(result.customization.renamed).toHaveLength(1);
    expect(result.sfDevRc.removedLegacyProjectId).toBe(true);
    expect(result.setupCommit.committed).toBe(true);
    expect(result.package?.packageId).toBe('0Ho000000000001AAA');
    expect(result.packageCommit?.committed).toBe(true);

    const target = path.join(work, 'billing-app');
    expect(JSON.parse(await fs.readFile(path.join(target, '.sfdevrc.json'), 'utf8'))).toStrictEqual({
      vcs: { provider: 'gitlab', projectId: '77', host: new URL(server.baseUrl).host },
    });
    expect(await fs.readFile(path.join(target, 'sfdx-project.json'), 'utf8')).toContain('sfdx-source/mypf');
    expect(deps.updatePackageDependencies).toHaveBeenCalledWith({
      connection: devHub,
      project: sfProject,
      mode: 'released',
    });
    expect(deps.registerUnlockedPackage).toHaveBeenCalledWith(
      expect.objectContaining({ connection: devHub, name: 'billing-app', path: 'sfdx-source/mypf' }),
    );
    expect(gitCalls.filter((args) => args[0] === 'commit').map((args) => args[2])).toStrictEqual([
      'chore: set up billing-app',
      'chore: register the billing-app unlocked package',
    ]);
    expect(JSON.stringify(gitCalls)).not.toContain(TOKEN);
  });

  it('skips the optional steps it was not asked for', async () => {
    routeGitLab();
    const events: InitProgressEvent[] = [];

    const result = await initProject(options({ onProgress: (event) => events.push(event) }));

    expect(events.filter((event) => event.status === 'skipped').map((event) => event.step)).toStrictEqual([
      'membership',
      'configure',
      'dependencies',
      'package',
      'push-package',
    ]);
    expect(result.package).toBeUndefined();
    expect(server.requests.map((request) => request.url)).not.toContain('/api/v4/user');
  });

  it('refuses a non-empty target directory before creating anything', async () => {
    routeGitLab();
    await fs.mkdir(path.join(work, 'billing-app'));
    await fs.writeFile(path.join(work, 'billing-app', 'keep.txt'), 'mine');

    const error = await initProject(options()).then(
      () => new Error('expected a rejection'),
      (caught: unknown) => caught as Error,
    );

    expect(error).not.toBeInstanceOf(InitProjectError);
    expect(error.message).toMatch(/already exists and is not empty, so no project was created/);
    expect(server.requests.filter((request) => request.method === 'POST')).toHaveLength(0);
  });

  it('refuses a non-member before creating anything', async () => {
    routeGitLab();
    server.route('/api/v4/groups/platform/members/all/7', (_req, res) => respondJson(res, 404, {}));

    await expect(initProject(options({ membershipGroup: 'platform' }))).rejects.toThrow('is not a member');
    expect(server.requests.filter((request) => request.method === 'POST')).toHaveLength(0);
  });

  it('carries what was done when a step fails after the project exists', async () => {
    routeGitLab();
    const failingPush: GitRunner = async (args, runnerOptions) => {
      if (args[0] === 'push') throw new Error('remote: You are not allowed to push');
      return git(args, runnerOptions);
    };

    const error = await initProject(options({ git: failingPush })).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InitProjectError);
    const failure = error as InitProjectError;
    expect(failure.step).toBe('push');
    expect(failure.message).toBe(
      `Project setup stopped at "push": remote: You are not allowed to push The project ${project.web_url} exists.`,
    );
    expect(failure.partial.project?.key).toBe('77');
    expect(failure.partial.customization?.renamed).toHaveLength(1);
    expect(failure.partial.setupCommit).toBeUndefined();
  });

  it('reports a package registration failure with the step it stopped at', async () => {
    routeGitLab();
    const deps = packageDependencies();
    deps.registerUnlockedPackage = vi.fn(async () => {
      throw new Error('Duplicate package name');
    });

    const error = await initProject(
      options({ package: { devHub, name: 'billing-app', path: 'sfdx-source/mypf' } }),
      deps,
    ).then(
      () => new Error('expected a rejection') as InitProjectError,
      (caught: unknown) => caught as InitProjectError,
    );

    expect(error.step).toBe('package');
    expect(error.partial.setupCommit?.committed).toBe(true);
    expect(deps.updatePackageDependencies).not.toHaveBeenCalled();
  });
  describe('with a host that is not GitLab', () => {
    /** A stand-in for another platform: no membership check, no post-create configuration. */
    function otherHost(): ProjectHost & { requests: unknown[] } {
      const requests: unknown[] = [];
      return {
        kind: 'github',
        host: undefined,
        gitCredential: { username: 'x-access-token', token: TOKEN },
        requests,
        async createFromTemplate(request) {
          requests.push(request);
          return {
            key: 'acme/billing-app',
            pathWithNamespace: 'acme/billing-app',
            webUrl: 'https://github.example/acme/billing-app',
            cloneUrl: 'https://github.example/acme/billing-app.git',
          };
        },
      };
    }

    it('runs the same steps, and records the host in .sfdevrc.json', async () => {
      const host = otherHost();
      const events: InitProgressEvent[] = [];

      const result = await initProject(options({ host, onProgress: (event) => events.push(event) }));

      expect(host.requests).toStrictEqual([options().project]);
      expect(result.project.key).toBe('acme/billing-app');
      expect(events.find((event) => event.step === 'configure')?.status).toBe('skipped');
      expect(gitCalls[0]).toStrictEqual([
        'clone',
        '--',
        'https://github.example/acme/billing-app.git',
        path.join(work, 'billing-app'),
      ]);
      expect(JSON.parse(await fs.readFile(path.join(work, 'billing-app', '.sfdevrc.json'), 'utf8'))).toStrictEqual({
        vcs: { provider: 'github', projectId: 'acme/billing-app' },
      });
      expect(server.requests).toHaveLength(0);
    });

    it('refuses a membership group the host cannot check, before creating anything', async () => {
      const host = otherHost();

      await expect(initProject(options({ host, membershipGroup: 'acme' }))).rejects.toThrow(
        "The github host can't check group membership",
      );
      expect(host.requests).toHaveLength(0);
    });
  });
});
