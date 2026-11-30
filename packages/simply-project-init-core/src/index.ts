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

// Everything exported from this file is this package's public API and is semver-covered: adding an
// export is a minor/patch change, but removing or renaming one is breaking. `test/index.test.ts`
// pins the exported-key list. See docs/design/0067-simply-project-init-core.md.

export {
  initProject,
  InitProjectError,
  type InitPackageOptions,
  type InitProgressEvent,
  type InitProjectDependencies,
  type InitProjectOptions,
  type InitProjectResult,
  type InitProjectStep,
} from './initProject.js';
export type { HostConfigurationResult, HostedProject, ProjectHost, ProjectTemplateRequest } from './projectHost.js';
export {
  applyProjectBaseline,
  assertGroupMembership,
  createProjectFromTemplate,
  gitlabProjectHost,
  type CreatedProject,
  type CreateProjectFromTemplateOptions,
  type GitLabProjectHostOptions,
} from './gitlabProject.js';
export {
  cloneProject,
  commitAndPush,
  defaultGitRunner,
  gitAuthEnv,
  redactToken,
  type CloneProjectOptions,
  type CommitAndPushOptions,
  type CommitAndPushResult,
  type GitCredential,
  type GitRunner,
} from './git.js';
export {
  customizeTemplate,
  type CustomizationResult,
  type SkippedCustomization,
  type TemplateCustomization,
  type TemplateRename,
  type TemplateReplacement,
  type TemplateTransform,
} from './customizeTemplate.js';
export { writeSfDevRcVcs, type SfDevRcVcs, type WriteSfDevRcVcsResult } from './sfDevRcVcs.js';
