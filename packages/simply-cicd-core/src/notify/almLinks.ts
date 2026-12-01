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

import type { SfDevRc } from '@simplysf/simply-core';
import type { AlmProvider, AlmRepositoryRef } from '../alm/index.js';
import { trimSlashes } from '../alm/host.js';

/** The explicitly passed (flag) settings that decide where issue references link to. */
export type AlmLinkSettings = {
  /**
   * The full URL an issue reference is appended to. Wins over everything else.
   *
   * @deprecated Pass `almHost` (and `almProjectPath` for GitLab Issues); the provider builds the URL.
   */
  almBaseUrl?: string;
  /** The issue tracker's hostname, e.g. `jira.example.com`. */
  almHost?: string;
  /** The project that holds the issues, for trackers that keep issues per repository (GitLab Issues). */
  almProjectPath?: string;
};

/**
 * The repository a pipeline's own commits come from, read from GitLab CI's predefined variables.
 * Trackers that keep issues per repository fall back to it.
 */
export function ciRepository(env: Record<string, string | undefined> = process.env): AlmRepositoryRef {
  return { host: nonBlank(env.CI_SERVER_HOST), projectPath: nonBlank(env.CI_PROJECT_PATH) };
}

/**
 * Resolves the URL issue references are appended to. The first source that yields one wins:
 *
 * 1. `settings.almBaseUrl` (deprecated), used as given.
 * 2. The provider's URL built from `settings.almHost`.
 * 3. `.sfdevrc.json`'s `alm.baseUrl` / `SIMPLY_ALM_BASE_URL` (deprecated), used as given.
 * 4. The provider's URL built from `.sfdevrc.json`'s `alm.host` / `SIMPLY_ALM_HOST`.
 * 5. The provider's URL built from `repository` alone. Only GitLab Issues builds one.
 *
 * `settings.almProjectPath` applies at every step that builds a URL. Returns `undefined` when no
 * source yields a URL, in which case references are rendered without links.
 */
export function resolveAlmIssueBaseUrl(
  provider: AlmProvider,
  settings: AlmLinkSettings = {},
  config: SfDevRc = {},
  repository: AlmRepositoryRef = ciRepository(),
): string | undefined {
  const build = (host: string | undefined): string | undefined =>
    provider.issueBaseUrl({ host, projectPath: nonBlank(settings.almProjectPath), repository });
  const explicitHost = nonBlank(settings.almHost);
  const configHost = nonBlank(config.alm?.host);

  return (
    stripTrailingSlash(settings.almBaseUrl) ??
    (explicitHost ? build(explicitHost) : undefined) ??
    stripTrailingSlash(config.alm?.baseUrl) ??
    (configHost ? build(configHost) : undefined) ??
    build(undefined)
  );
}

function nonBlank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === '' ? undefined : trimmed;
}

function stripTrailingSlash(value: string | undefined): string | undefined {
  const trimmed = nonBlank(value);
  return trimmed === undefined ? undefined : trimSlashes(trimmed, { leading: false });
}
