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

import { describe, expect, it } from 'vitest';
import { createAlmProvider } from '../../src/alm/index.js';
import { ciRepository, resolveAlmIssueBaseUrl } from '../../src/notify/almLinks.js';

const jira = createAlmProvider('jira');
const gitlab = createAlmProvider('gitlab-issues');
const noRepository = {};

describe('resolveAlmIssueBaseUrl', () => {
  it('uses the deprecated almBaseUrl as given, over everything else', () => {
    expect(
      resolveAlmIssueBaseUrl(
        jira,
        { almBaseUrl: 'https://legacy.example.com/browse/', almHost: 'jira.example.com' },
        { alm: { host: 'config.example.com' } },
        noRepository,
      ),
    ).toBe('https://legacy.example.com/browse');
  });

  it("builds the provider's URL from almHost over the config", () => {
    expect(
      resolveAlmIssueBaseUrl(
        jira,
        { almHost: 'jira.example.com' },
        { alm: { host: 'config.example.com', baseUrl: 'https://config.example.com/browse' } },
        noRepository,
      ),
    ).toBe('https://jira.example.com/browse');
  });

  it("uses the config's deprecated baseUrl over its host", () => {
    expect(
      resolveAlmIssueBaseUrl(
        jira,
        {},
        { alm: { host: 'config.example.com', baseUrl: 'https://legacy.example.com/browse' } },
        noRepository,
      ),
    ).toBe('https://legacy.example.com/browse');
  });

  it("builds the provider's URL from the config's host", () => {
    expect(resolveAlmIssueBaseUrl(jira, {}, { alm: { host: 'config.example.com' } }, noRepository)).toBe(
      'https://config.example.com/browse',
    );
  });

  it('ignores blank values', () => {
    expect(resolveAlmIssueBaseUrl(jira, { almBaseUrl: ' ', almHost: '' }, { alm: { host: 'jira.example.com' } })).toBe(
      'https://jira.example.com/browse',
    );
  });

  it('has no URL for Jira without a host', () => {
    expect(resolveAlmIssueBaseUrl(jira, {}, {}, { host: 'gitlab.example.com', projectPath: 'group/app' })).toBe(
      undefined,
    );
  });

  it('falls back to the repository for GitLab Issues', () => {
    expect(resolveAlmIssueBaseUrl(gitlab, {}, {}, { host: 'gitlab.example.com', projectPath: 'group/app' })).toBe(
      'https://gitlab.example.com/group/app/-/issues',
    );
  });

  it('applies almProjectPath with a configured host', () => {
    expect(
      resolveAlmIssueBaseUrl(
        gitlab,
        { almProjectPath: 'tracker/project' },
        { alm: { host: 'issues.example.com' } },
        { host: 'gitlab.example.com', projectPath: 'group/app' },
      ),
    ).toBe('https://issues.example.com/tracker/project/-/issues');
  });
});

describe('ciRepository', () => {
  it("reads GitLab CI's predefined variables, treating blanks as unset", () => {
    expect(ciRepository({ CI_SERVER_HOST: 'gitlab.example.com', CI_PROJECT_PATH: 'group/app' })).toEqual({
      host: 'gitlab.example.com',
      projectPath: 'group/app',
    });
    expect(ciRepository({ CI_SERVER_HOST: ' ' })).toEqual({ host: undefined, projectPath: undefined });
  });
});
