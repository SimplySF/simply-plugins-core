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

import type { VcsProviderKind } from '@simplysf/simply-core';
import type { GitCredential } from './git.js';

/** What to create, in terms every hosting platform has. A host maps it onto its own API. */
export type ProjectTemplateRequest = {
  /** The project's display name. */
  name: string;
  /** The repository's path segment, e.g. `billing-app`. */
  path: string;
  /** Where it lives: a GitLab group path, a GitHub organization. Omitted, the token's own namespace. */
  namespace?: string;
  /** The template to create it from: a GitLab project path or id, a GitHub `owner/repo`. */
  template: string;
  /** `internal` exists only on some platforms; a host that lacks it says so. */
  visibility?: 'private' | 'internal' | 'public';
  description?: string;
};

/** The project as created, in terms every hosting platform has. */
export type HostedProject = {
  /** How the platform addresses the project: GitLab's numeric id, GitHub's `owner/repo`. Recorded as `vcs.projectId`. */
  key: string;
  /** The full path, e.g. `platform/apps/billing-app`. */
  pathWithNamespace: string;
  webUrl: string;
  /** The HTTPS URL `git clone` takes. */
  cloneUrl: string;
};

/** What a post-create configuration step did: GitLab's configuration baseline, for one. */
export type HostConfigurationResult = {
  applied: number;
  /** Set when it stopped part-way; what came before is already applied. */
  error?: string;
  failedSection?: string;
};

/**
 * A source-control hosting platform, as `initProject` needs it. Everything platform-specific about
 * creating a project lives behind this: the API, how long a template takes to land, how git
 * authenticates, and any configuration the platform applies afterwards.
 *
 * `gitlabProjectHost` is the implementation this package ships; another platform is another
 * implementation, not a change to `initProject`. See docs/design/0067-simply-project-init-core.md.
 */
export interface ProjectHost {
  /** Recorded in `.sfdevrc.json` as `vcs.provider`. */
  readonly kind: VcsProviderKind;
  /** Recorded as `vcs.host`. Undefined for the platform's own SaaS host, which is the provider default. */
  readonly host?: string;
  /** How git authenticates over HTTPS for clone and push. */
  readonly gitCredential: GitCredential;

  /**
   * Refuses unless the token's user belongs to `group` (a GitLab group, a GitHub organization or
   * team). Optional: `initProject` refuses a `membershipGroup` for a host that can't check one.
   *
   * @returns A short description of the membership, for progress output.
   */
  assertMembership?(group: string): Promise<string | undefined>;

  /**
   * Creates the project from its template and returns once the template's content is in it, so it
   * can be cloned. A failure after the project exists says so, and names it.
   */
  createFromTemplate(request: ProjectTemplateRequest, onWait?: (status: string) => void): Promise<HostedProject>;

  /**
   * Applies the platform's post-create configuration, when the host was set up with any. Optional;
   * a failure part-way is returned, not thrown, because the project is usable without it.
   */
  configure?(project: HostedProject): Promise<HostConfigurationResult>;
}
