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

import { expect, it } from 'vitest';
import * as api from '../src/index.js';

/** Pins the public runtime surface: removing or renaming one of these is a breaking change. */
it('exports the expected set of runtime values', () => {
  expect(Object.keys(api).sort()).toStrictEqual([
    'InitProjectError',
    'applyProjectBaseline',
    'assertGroupMembership',
    'cloneProject',
    'commitAndPush',
    'createProjectFromTemplate',
    'customizeTemplate',
    'defaultGitRunner',
    'gitAuthEnv',
    'gitlabProjectHost',
    'initProject',
    'redactToken',
    'writeSfDevRcVcs',
  ]);
});
