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
import * as root from '../src/index.js';
import * as alm from '../src/alm/index.js';
import * as build from '../src/build/index.js';
import * as deploy from '../src/deploy/index.js';
import * as happySoup from '../src/happySoup/index.js';
import * as kernel from '../src/kernel.js';
import * as notify from '../src/notify/index.js';
import * as schemas from '../src/schemas/index.js';
import * as sfdxDependabot from '../src/sfdxDependabot/index.js';
import * as vcs from '../src/vcs/index.js';

const slices = {
  alm,
  build,
  deploy,
  happySoup,
  kernel,
  notify,
  schemas,
  sfdxDependabot,
  vcs,
};

describe('subpath exports', () => {
  it('publishes every root runtime export on exactly the slices that own it', () => {
    const sliceKeys = new Set(Object.values(slices).flatMap((slice) => Object.keys(slice)));
    expect([...sliceKeys].sort()).toStrictEqual(Object.keys(root).sort());
  });

  it('keeps logger off the build and alm slices', () => {
    expect(alm).not.toHaveProperty('logger');
    expect(build).not.toHaveProperty('logger');
    expect(kernel.logger).toBe(root.logger);
  });

  it('exposes a representative runtime value on each slice', () => {
    expect(alm.createAlmProvider).toBe(root.createAlmProvider);
    expect(vcs.createVcsProvider).toBe(root.createVcsProvider);
    expect(build.createScratchOrg).toBe(root.createScratchOrg);
    expect(deploy.deployProject).toBe(root.deployProject);
    expect(notify.sendNotification).toBe(root.sendNotification);
    expect(happySoup.createReleaseBranch).toBe(root.createReleaseBranch);
    expect(sfdxDependabot.processProject).toBe(root.processProject);
    expect(schemas.deployConfigSchema).toBe(root.deployConfigSchema);
    expect(kernel.runSf).toBe(root.runSf);
  });
});
