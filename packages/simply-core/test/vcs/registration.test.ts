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
import { createVcsProvider, GitHubProvider, GitLabProvider, listVcsProviderKinds } from '../../src/vcs/index.js';

describe('VCS subpath registration', () => {
  it('registers the built-in GitHub and GitLab providers', () => {
    expect(listVcsProviderKinds()).toStrictEqual(['github', 'gitlab']);

    const github = createVcsProvider('github', { token: 'test-token' });
    const gitlab = createVcsProvider('gitlab', { token: 'test-token' });

    expect(github).toBeInstanceOf(GitHubProvider);
    expect(gitlab).toBeInstanceOf(GitLabProvider);
    expect(github.kind).toBe('github');
    expect(gitlab.kind).toBe('gitlab');
  });
});
