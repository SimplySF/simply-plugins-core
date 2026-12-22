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
import * as api from '../src/index.js';
import { listVcsProviderKinds } from '../src/vcs/registry.js';

/**
 * Pins down this package's public API surface. Types are erased at runtime and so can't be checked
 * here — TypeScript's own compilation of this file is what would catch a type export being removed
 * (this file doesn't currently import any type-only export, so add one if that changes). This test
 * guards the *value* exports (functions, classes) that survive to runtime.
 *
 * Updating this list is expected when the API deliberately grows. A test failure from a removed or
 * renamed key is the signal to treat the change as breaking (see `src/index.ts`'s header comment).
 *
 * This file must not import `src/vcs/index.ts`. That module registers the built-in providers on a
 * process-global map, and the registration check below has to see the map before that happens.
 */
describe('package root', () => {
  it('exports the expected set of runtime values', () => {
    expect(Object.keys(api).sort()).toStrictEqual([
      'ALM_PROVIDER_KINDS',
      'DEFAULT_PROBE_PATH',
      'IDENTITY_VERIFICATION_MESSAGE',
      'LEGACY_SFDEVRC_FILENAME',
      'LOCAL_PACKAGE_LABEL',
      'LOCAL_PUBLISHER_NAME',
      'NEW_STATE_FORM_PATH',
      'PACKAGE_PREFIX_PACKAGE2',
      'PACKAGE_PREFIX_PACKAGE2_VERSION',
      'PACKAGE_PREFIX_SUBSCRIBER_PACKAGE',
      'PACKAGE_PREFIX_SUBSCRIBER_PACKAGE_VERSION',
      'RetryAttemptTimeoutError',
      'SFDEVRC_ENV_VARS',
      'SFDEVRC_FILENAME',
      'SFDX_PROJECT_FILE_NAME',
      'SetupSession',
      'SetupTransportError',
      'SfDevRcError',
      'SkipFirstLineTransform',
      'VCS_PROVIDER_KINDS',
      'apiBudgetError',
      'authenticateClientCredentials',
      'checkApiBudget',
      'chunk',
      'chunkedInQuery',
      'createCsvFileWriter',
      'defaultGitRunner',
      'ensureDirectory',
      'escapeSoqlLiteral',
      'executeGit',
      'findSfDevRcPath',
      'getDefaultPackageDirectory',
      'getPluginConfig',
      'isIdentityVerificationPage',
      'isLoginPage',
      'isPackage2Id',
      'isPackage2VersionId',
      'isSubscriberPackageId',
      'isSubscriberPackageVersionId',
      'loadJsonConfig',
      'loadJsonConfigSync',
      'loadSfDevRc',
      'mapChunked',
      'mapConcurrent',
      'normalizePublisherName',
      'openSetupSession',
      'parseJsonConfig',
      'queryRecords',
      'readPackageManifestMembers',
      'readSfdxProject',
      'resolveAlmProjectKeys',
      'resolveAlmProviderKind',
      'resolvePackageNamesByApiName',
      'resolvePackageNamesBySubjectId',
      'resolveVcsProviderKind',
      'resolveVcsSettings',
      'retryWithBackoff',
      'scriptRedirectTarget',
      'sfDevRcSchema',
      'streamBulkQuery',
      'streamBulkQueryToFile',
      'timestampForFileName',
      'writeRecordsToCsvFile',
    ]);
  });

  it('does not register a VCS provider', () => {
    expect(api).not.toHaveProperty('createVcsProvider');
    expect(listVcsProviderKinds()).toStrictEqual([]);
  });
});
