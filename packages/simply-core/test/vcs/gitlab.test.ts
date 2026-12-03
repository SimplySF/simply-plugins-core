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

import { HttpError } from '@simplysf/simply-gitlab-core';
import { respondJson, startTestServer, type TestServer } from '@simplysf/simply-gitlab-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitLabProvider } from '../../src/vcs/gitlab.js';

const host = 'gitlab.example.com';
const token = 'test-token';

/**
 * Most cases run against a local HTTP server, so the real `@simplysf/simply-gitlab-core` transport
 * (headers, encoding, paging, error mapping) is what gets exercised.
 */
let server: TestServer;

beforeEach(async () => {
  server = await startTestServer();
});

afterEach(async () => {
  await server.close();
});

const API = '/api/v4';

function provider(extra: { tokenKind?: 'personal' | 'job' } = {}): GitLabProvider {
  return new GitLabProvider({ apiUrl: `${server.baseUrl}${API}`, token, ...extra });
}

function bodyOf(index = 0): Record<string, unknown> {
  return JSON.parse(server.requests[index]?.body ?? 'null') as Record<string, unknown>;
}

function urlOf(index = 0): string | undefined {
  return server.requests[index]?.url;
}

describe('GitLabProvider configuration', () => {
  it('throws if the token is missing', () => {
    expect(() => new GitLabProvider({ host, token: '' })).toThrow('GitLab access token is required.');
  });

  it('falls back to gitlab.com when no host is supplied', () => {
    const fallback = new GitLabProvider({ token });
    expect(fallback.host).toBe('gitlab.com');
    expect(fallback.apiUrl).toBe('https://gitlab.com/api/v4');
  });

  it('derives the API URL from the host, and the host from an explicit API URL', () => {
    expect(new GitLabProvider({ host, token }).apiUrl).toBe(`https://${host}/api/v4`);
    expect(new GitLabProvider({ token, apiUrl: `https://${host}/api/v4/` }).host).toBe(host);
    expect(new GitLabProvider({ token, apiUrl: `https://${host}/gitlab/api/v4` }).apiUrl).toBe(
      `https://${host}/gitlab/api/v4`,
    );
  });

  it('refuses an API URL that does not end in /api/v4, since every call would 404', () => {
    expect(() => new GitLabProvider({ token, apiUrl: `https://${host}/api` })).toThrow(/must end in \/api\/v4/);
  });

  it('sends PRIVATE-TOKEN by default, and JOB-TOKEN when tokenKind is "job"', async () => {
    const seen: Array<Record<string, unknown>> = [];
    server.route(`${API}/projects/123/variables`, (req, res) => {
      seen.push(req.headers);
      respondJson(res, 200, []);
    });

    await provider().getProjectVariables('123');
    await provider({ tokenKind: 'job' }).getProjectVariables('123');

    expect(seen[0]?.['private-token']).toBe(token);
    expect(seen[0]?.['job-token']).toBeUndefined();
    expect(seen[1]?.['job-token']).toBe(token);
    expect(seen[1]?.['private-token']).toBeUndefined();
  });

  it('builds merge request URLs under GitLab’s /-/merge_requests/ path', () => {
    const gitlab = new GitLabProvider({ host, token });

    expect(gitlab.buildChangeRequestUrl('https://gitlab.com/group/project', 45)).toBe(
      'https://gitlab.com/group/project/-/merge_requests/45',
    );
    // A trailing slash on the project URL shouldn't double up.
    expect(gitlab.buildChangeRequestUrl('https://gitlab.com/group/project/', '45')).toBe(
      'https://gitlab.com/group/project/-/merge_requests/45',
    );
  });

  it('builds authenticated remote URLs for push/tag and CI-job clone operations', () => {
    const gitlab = new GitLabProvider({ host, token });

    expect(gitlab.buildAuthenticatedRemoteUrl('access-token', 'group/project')).toBe(
      `https://oauth2:access-token@${host}/group/project.git`,
    );
    expect(gitlab.buildCiCloneUrl('ci-job-token', 'group/project')).toBe(
      `https://gitlab-ci-token:ci-job-token@${host}/group/project.git`,
    );
  });
});

describe('GitLabProvider projects, files, and branches', () => {
  it('lists every project in the group across pages, in the full view and including archived ones', async () => {
    server.route(`${API}/groups/123/projects`, (req, res) => {
      const page = new URL(req.url ?? '/', 'http://x').searchParams.get('page');
      if (page === '1') {
        respondJson(res, 200, [{ id: 1, name: 'proj-1', path_with_namespace: 'group/proj-1', archived: true }], {
          'x-next-page': '2',
        });
      } else {
        respondJson(res, 200, [{ id: 2, name: 'proj-2', path_with_namespace: 'group/proj-2', empty_repo: true }]);
      }
    });

    const projects = await provider().listProjects('123');

    expect(projects).toHaveLength(2);
    expect(projects[0]).toMatchObject({ id: 1, key: '1', pathWithNamespace: 'group/proj-1', archived: true });
    expect(projects[1]).toMatchObject({ id: 2, name: 'proj-2', empty: true });
    const query = new URL(urlOf() ?? '', 'http://x').searchParams;
    // The reduced view leaves out archived, empty_repo, and the fork fields.
    expect(query.get('simple')).toBe('false');
    expect(query.has('archived')).toBe(false);
    // Projects other groups share in are listed, as they were before this provider used the client.
    expect(query.get('with_shared')).toBe('true');
    expect(query.get('include_subgroups')).toBe('true');
  });

  it('returns no projects when the first page is empty', async () => {
    server.route(`${API}/groups/123/projects`, (_req, res) => respondJson(res, 200, []));

    await expect(provider().listProjects('123')).resolves.toHaveLength(0);
    expect(server.requests).toHaveLength(1);
  });

  it('reads a file raw, encoding its path', async () => {
    server.route(`${API}/projects/123/repository/files/config%2Fsfdx-project.json/raw`, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('{"packageDirectories":[]}');
    });

    await expect(provider().getFileContent('123', 'config/sfdx-project.json', 'main')).resolves.toBe(
      '{"packageDirectories":[]}',
    );
    expect(urlOf()).toContain('?ref=main');
  });

  it('raises a typed error carrying the status, whose message still names it', async () => {
    server.route(`${API}/projects/123/repository/files/sfdx-project.json/raw`, (_req, res) =>
      respondJson(res, 404, { message: '404 File Not Found' }),
    );

    const error = await provider()
      .getFileContent('123', 'sfdx-project.json', 'main')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(404);
    // Callers such as dependabotRun still look for the status in the text.
    expect((error as Error).message).toContain('404');
  });

  it('branchExists answers false on a 404 and rethrows other errors', async () => {
    server.route(`${API}/projects/123/repository/branches/missing-branch`, (_req, res) =>
      respondJson(res, 404, { message: '404 Branch Not Found' }),
    );
    server.route(`${API}/projects/123/repository/branches/feature%2Fx`, (_req, res) =>
      respondJson(res, 200, { name: 'feature/x' }),
    );
    server.route(`${API}/projects/123/repository/branches/forbidden`, (_req, res) =>
      respondJson(res, 400, { message: 'bad' }),
    );

    await expect(provider().branchExists('123', 'missing-branch')).resolves.toBe(false);
    await expect(provider().branchExists('123', 'feature/x')).resolves.toBe(true);
    await expect(provider().branchExists('123', 'forbidden')).rejects.toMatchObject({ status: 400 });
  });

  it('deleteBranch sends DELETE on the encoded branch, and treats a 404 as done', async () => {
    server.route(`${API}/projects/123/repository/branches/branch-sync%2Fenvironment%2Fuat`, (_req, res) => {
      res.writeHead(204);
      res.end();
    });
    server.route(`${API}/projects/123/repository/branches/gone`, (_req, res) =>
      respondJson(res, 404, { message: '404 Branch Not Found' }),
    );
    server.route(`${API}/projects/123/repository/branches/protected`, (_req, res) =>
      respondJson(res, 403, { message: '403 Forbidden' }),
    );

    await expect(provider().deleteBranch('123', 'branch-sync/environment/uat')).resolves.toBeUndefined();
    expect(server.requests[0]?.method).toBe('DELETE');
    await expect(provider().deleteBranch('123', 'gone')).resolves.toBeUndefined();
    await expect(provider().deleteBranch('123', 'protected')).rejects.toMatchObject({ status: 403 });
  });

  it('commits a file once, and does not resend it after a 502', async () => {
    let calls = 0;
    server.route(`${API}/projects/123/repository/commits`, (_req, res) => {
      calls += 1;
      if (calls === 1) respondJson(res, 201, { id: 'c1' });
      else respondJson(res, 502, { message: 'bad gateway' });
    });

    await expect(provider().commitFile('123', 'main', 'msg', 'a.txt', 'content')).resolves.toMatchObject({
      id: 'c1',
    });
    expect(bodyOf()).toEqual({
      branch: 'main',
      commit_message: 'msg',
      actions: [{ action: 'update', file_path: 'a.txt', content: 'content' }],
    });

    const error = await provider()
      .commitFile('123', 'main', 'msg', 'a.txt', 'content')
      .catch((caught: unknown) => caught);
    expect((error as HttpError).maybeApplied).toBe(true);
    expect(calls).toBe(2);
  });

  it('getProjectVariables swallows errors and returns an empty array', async () => {
    server.route(`${API}/projects/123/variables`, (_req, res) => respondJson(res, 403, { message: 'Forbidden' }));

    await expect(provider().getProjectVariables('123')).resolves.toEqual([]);
  });

  it('getProjectVariables normalizes key/value pairs, reading past the first page', async () => {
    server.route(`${API}/projects/123/variables`, (req, res) => {
      const page = new URL(req.url ?? '/', 'http://x').searchParams.get('page');
      if (page === '1') respondJson(res, 200, [{ key: 'FOO', value: 'bar' }], { 'x-next-page': '2' });
      else respondJson(res, 200, [{ key: 'BAZ', value: 'qux' }]);
    });

    expect(await provider().getProjectVariables('123')).toEqual([
      { key: 'FOO', value: 'bar', raw: { key: 'FOO', value: 'bar' } },
      { key: 'BAZ', value: 'qux', raw: { key: 'BAZ', value: 'qux' } },
    ]);
  });

  it('compareRefs normalizes the commits between two refs', async () => {
    server.route(`${API}/projects/123/repository/compare`, (_req, res) =>
      respondJson(res, 200, {
        commits: [
          { id: 'abc123', message: 'fix: ABC-1' },
          { id: 'def456', message: 'chore: bump' },
        ],
      }),
    );

    const commits = await provider().compareRefs('123', 'v1.0.0', 'v1.1.0');

    expect(commits).toEqual([
      { sha: 'abc123', message: 'fix: ABC-1', raw: { id: 'abc123', message: 'fix: ABC-1' } },
      { sha: 'def456', message: 'chore: bump', raw: { id: 'def456', message: 'chore: bump' } },
    ]);
    expect(urlOf()).toBe(`${API}/projects/123/repository/compare?from=v1.0.0&to=v1.1.0`);
  });

  it('compareRefs returns an empty array when there are no commits', async () => {
    server.route(`${API}/projects/123/repository/compare`, (_req, res) => respondJson(res, 200, { commits: [] }));

    await expect(provider().compareRefs('123', 'v1.0.0', 'v1.0.0')).resolves.toEqual([]);
  });
});

describe('GitLabProvider merge requests', () => {
  const mergeRequestFixture = {
    id: 9001,
    iid: 12,
    title: 'Draft: Release 2026-10-19',
    source_branch: 'release/2026-10-19',
    target_branch: 'environment/production',
    web_url: 'https://gitlab.example.com/group/proj/-/merge_requests/12',
    state: 'opened',
    draft: true,
    sha: 'abc123',
  };

  it('createMergeRequest includes labels only when provided', async () => {
    server.route(`${API}/projects/123/merge_requests`, (_req, res) => respondJson(res, 201, mergeRequestFixture));

    await provider().createMergeRequest('123', 'a', 'b', 't', 'd');
    await provider().createMergeRequest('123', 'a', 'b', 't', 'd', ['x', 'y']);

    expect(bodyOf(0).labels).toBeUndefined();
    expect(bodyOf(1).labels).toBe('x,y');
  });

  it('createMergeRequest removes the source branch by default, and marks a draft with a title prefix', async () => {
    server.route(`${API}/projects/123/merge_requests`, (_req, res) => respondJson(res, 201, mergeRequestFixture));

    await provider().createMergeRequest('123', 'a', 'b', 'Release 2026-10-19', 'd');
    await provider().createMergeRequest('123', 'a', 'b', 'Release 2026-10-19', 'd', undefined, {
      draft: true,
      removeSourceBranch: false,
    });
    await provider().createMergeRequest('123', 'a', 'b', 'Draft: already', 'd', undefined, { draft: true });

    expect(bodyOf(0)).toMatchObject({ title: 'Release 2026-10-19', remove_source_branch: true });
    expect(bodyOf(1)).toMatchObject({ title: 'Draft: Release 2026-10-19', remove_source_branch: false });
    expect(bodyOf(2).title).toBe('Draft: already');
  });

  it('findOpenMergeRequest returns undefined when none are open, and asks for one opened match', async () => {
    server.route(`${API}/projects/123/merge_requests`, (_req, res) => respondJson(res, 200, []));

    await expect(provider().findOpenMergeRequest('123', 'a', 'b')).resolves.toBeUndefined();
    const query = new URL(urlOf() ?? '', 'http://x').searchParams;
    expect(query.get('state')).toBe('opened');
    expect(query.get('source_branch')).toBe('a');
    expect(query.get('target_branch')).toBe('b');
  });

  it('getMergeRequest normalizes state, draft, and the head SHA', async () => {
    server.route(`${API}/projects/group%2Fproj/merge_requests/12`, (_req, res) =>
      respondJson(res, 200, mergeRequestFixture),
    );

    const mergeRequest = await provider().getMergeRequest('group/proj', 12);

    expect(mergeRequest).toMatchObject({ iid: 12, state: 'open', draft: true, headSha: 'abc123' });
  });

  it.each([
    ['locked', 'open'],
    ['merged', 'merged'],
    ['closed', 'closed'],
  ])('reads GitLab state %s as %s', async (state, expected) => {
    server.route(`${API}/projects/123/merge_requests/12`, (_req, res) =>
      respondJson(res, 200, { ...mergeRequestFixture, state }),
    );

    expect((await provider().getMergeRequest('123', 12)).state).toBe(expected);
  });

  it('findMergeRequests filters by GitLab state and both branches, newest first', async () => {
    let calls = 0;
    server.route(`${API}/projects/123/merge_requests`, (_req, res) => {
      calls += 1;
      respondJson(res, 200, calls === 1 ? [mergeRequestFixture] : []);
    });

    const open = await provider().findMergeRequests('123', 'release/2026-10-19', 'environment/production', 'open');
    await provider().findMergeRequests('123', 'release/2026-10-19', 'environment/production', 'merged');

    expect(open).toHaveLength(1);
    const first = new URL(urlOf(0) ?? '', 'http://x').searchParams;
    expect(first.get('state')).toBe('opened');
    expect(first.get('source_branch')).toBe('release/2026-10-19');
    expect(first.get('target_branch')).toBe('environment/production');
    expect(first.get('order_by')).toBe('created_at');
    expect(first.get('sort')).toBe('desc');
    expect(new URL(urlOf(1) ?? '', 'http://x').searchParams.get('state')).toBe('merged');
  });

  it.each([
    ['mergeable', { state: 'mergeable' }],
    ['checking', { state: 'checking' }],
    ['unchecked', { state: 'checking' }],
    ['ci_still_running', { state: 'checking' }],
    ['not_approved', { state: 'blocked', reason: 'approvals' }],
    ['ci_must_pass', { state: 'blocked', reason: 'checks' }],
    ['need_rebase', { state: 'blocked', reason: 'conflict' }],
    ['discussions_not_resolved', { state: 'blocked', reason: 'discussions' }],
    ['draft_status', { state: 'blocked', reason: 'draft' }],
    ['jira_association_missing', { state: 'blocked', reason: 'other' }],
  ])('getMergeability maps %s', async (status, expected) => {
    server.route(`${API}/projects/123/merge_requests/12`, (_req, res) =>
      respondJson(res, 200, { ...mergeRequestFixture, detailed_merge_status: status }),
    );

    const mergeability = await provider().getMergeability('123', { iid: 12 } as never);

    expect(urlOf()).toBe(`${API}/projects/123/merge_requests/12?with_merge_status_recheck=true`);
    expect(mergeability).toMatchObject({ ...expected, detail: status });
  });

  it('markMergeRequestReady drops the draft prefix from the title', async () => {
    server.route(`${API}/projects/123/merge_requests/12`, (_req, res) =>
      respondJson(res, 200, { ...mergeRequestFixture, title: 'Release 2026-10-19', draft: false }),
    );

    const ready = await provider().markMergeRequestReady('123', {
      iid: 12,
      title: 'Draft: Release 2026-10-19',
    } as never);

    expect(server.requests[0]?.method).toBe('PUT');
    expect(bodyOf()).toEqual({ title: 'Release 2026-10-19' });
    expect(ready.draft).toBe(false);
  });

  it('updateMergeRequest addresses the iid and sends labels only when given', async () => {
    server.route(`${API}/projects/123/merge_requests/12`, (_req, res) => respondJson(res, 200, mergeRequestFixture));

    await provider().updateMergeRequest('123', { iid: 12 } as never, 'T', 'D');

    expect(server.requests[0]?.method).toBe('PUT');
    expect(bodyOf()).toEqual({ title: 'T', description: 'D' });
  });

  it('mergeMergeRequest sends the SHA guard and options, and returns the merge commit', async () => {
    server.route(`${API}/projects/123/merge_requests/12/merge`, (_req, res) =>
      respondJson(res, 200, { ...mergeRequestFixture, state: 'merged', merge_commit_sha: 'm1' }),
    );

    const result = await provider().mergeMergeRequest('123', { iid: 12 } as never, {
      sha: 'abc123',
      squash: true,
      removeSourceBranch: false,
    });

    expect(server.requests[0]?.method).toBe('PUT');
    expect(bodyOf()).toEqual({ sha: 'abc123', squash: true, should_remove_source_branch: false });
    expect(result.mergeCommitSha).toBe('m1');
  });

  it('mergeMergeRequest leaves the source-branch setting to the merge request when not given', async () => {
    server.route(`${API}/projects/123/merge_requests/12/merge`, (_req, res) =>
      respondJson(res, 200, mergeRequestFixture),
    );

    await provider().mergeMergeRequest('123', { iid: 12 } as never);

    expect(bodyOf()).toEqual({ squash: false });
  });

  it('reports a moved branch as a 409 that callers matching on the status still recognise', async () => {
    server.route(`${API}/projects/123/merge_requests/12/merge`, (_req, res) =>
      respondJson(res, 409, { message: 'SHA does not match HEAD of source branch' }),
    );

    const error = await provider()
      .mergeMergeRequest('123', { iid: 12 } as never, { sha: 'old' })
      .then(
        () => new Error('expected a rejection'),
        (caught: unknown) => caught as Error,
      );

    // mergeReleaseMergeRequest tests the message with /\b409\b/.
    expect(error.message).toMatch(/\b409\b/);
  });
});

describe('GitLabProvider releases and the default branch', () => {
  const selfUrl = 'https://gitlab.example.com/group/proj/-/releases/v1.2.0.13';
  const releaseFixture = { tag_name: 'v1.2.0.13', name: 'v1.2.0', _links: { self: selfUrl } };

  it('findRelease normalizes a release, addressing the project by path', async () => {
    server.route(`${API}/projects/group%2Fproj/releases/v1.2.0.13`, (_req, res) =>
      respondJson(res, 200, releaseFixture),
    );

    const release = await provider().findRelease('group/proj', 'v1.2.0.13');

    expect(release).toMatchObject({ tagName: 'v1.2.0.13', name: 'v1.2.0', webUrl: selfUrl });
  });

  it('findRelease returns undefined on a 404, and rethrows anything else', async () => {
    server.route(`${API}/projects/123/releases/missing`, (_req, res) => respondJson(res, 404, { message: '404' }));
    server.route(`${API}/projects/123/releases/denied`, (_req, res) => respondJson(res, 403, { message: 'denied' }));

    await expect(provider().findRelease('123', 'missing')).resolves.toBeUndefined();
    await expect(provider().findRelease('123', 'denied')).rejects.toThrow('403');
  });

  it('createRelease posts the tag and name, and a description only when given', async () => {
    server.route(`${API}/projects/123/releases`, (_req, res) => respondJson(res, 201, releaseFixture));

    await provider().createRelease('123', { tagName: 'v1.2.0.13', name: 'v1.2.0' });
    await provider().createRelease('123', { tagName: 'v1.2.0.13', name: 'v1.2.0', description: 'notes' });

    expect(server.requests[0]?.method).toBe('POST');
    expect(bodyOf(0)).toEqual({ tag_name: 'v1.2.0.13', name: 'v1.2.0' });
    expect(bodyOf(1)).toMatchObject({ description: 'notes' });
  });

  it('setDefaultBranch puts default_branch on the project', async () => {
    server.route(`${API}/projects/123`, (_req, res) => respondJson(res, 200, { id: 123 }));

    await provider().setDefaultBranch('123', 'release/v1.3.0');

    expect(server.requests[0]?.method).toBe('PUT');
    expect(bodyOf()).toEqual({ default_branch: 'release/v1.3.0' });
  });

  it('does not retry other errors', async () => {
    server.route(`${API}/projects/123`, (_req, res) => respondJson(res, 400, { message: 'something else' }));

    await expect(provider().setDefaultBranch('123', 'release/v1.3.0')).rejects.toMatchObject({ status: 400 });
    expect(server.requests).toHaveLength(1);
  });

  it('never puts the token in an error message', async () => {
    server.route(`${API}/projects/123`, (_req, res) => respondJson(res, 400, { message: 'boom' }));

    const error = await provider()
      .setDefaultBranch('123', 'release/v1.3.0')
      .then(
        () => new Error('expected a rejection'),
        (caught: unknown) => caught as Error,
      );

    expect(error.message).not.toContain(token);
  });

  /**
   * The waits here add up to 15 seconds, so these two cases use fake timers. A real server does not
   * mix with fake timers (the transport's own deadline is a timer too), so `fetch` is stubbed with
   * real `Response` objects instead.
   */
  describe('when GitLab has not seen a just-pushed branch yet', () => {
    const unknownBranch = (): Response =>
      new Response(
        JSON.stringify({ message: { base: ["Could not change HEAD: branch 'release/v1.3.0' does not exist"] } }),
        { status: 400, headers: { 'content-type': 'application/json' } },
      );
    const accepted = (): Response =>
      new Response(JSON.stringify({ id: 123 }), { status: 200, headers: { 'content-type': 'application/json' } });
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('retries until GitLab accepts the branch', async () => {
      fetchMock
        .mockResolvedValueOnce(unknownBranch())
        .mockResolvedValueOnce(unknownBranch())
        .mockResolvedValueOnce(accepted());

      const done = new GitLabProvider({ host, token }).setDefaultBranch('123', 'release/v1.3.0');
      await vi.runAllTimersAsync();
      await done;

      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('gives up with GitLab’s error after the last retry', async () => {
      fetchMock.mockImplementation(unknownBranch);

      const done = new GitLabProvider({ host, token }).setDefaultBranch('123', 'release/v1.3.0').then(
        () => new Error('expected a rejection'),
        (caught: unknown) => caught as Error,
      );
      await vi.runAllTimersAsync();
      const error = await done;

      expect(error.message).toContain("branch 'release/v1.3.0' does not exist");
      expect(fetchMock).toHaveBeenCalledTimes(6);
    });
  });
});
