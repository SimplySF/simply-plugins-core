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
import { trimTrailingSlashes } from '../../src/vcs/urls.js';

describe('trimTrailingSlashes', () => {
  it.each([
    ['https://gitlab.example.com/api/v4/', 'https://gitlab.example.com/api/v4'],
    ['https://gitlab.example.com/api/v4///', 'https://gitlab.example.com/api/v4'],
    ['https://gitlab.example.com/api/v4', 'https://gitlab.example.com/api/v4'],
    ['///', ''],
    ['', ''],
  ])('trims %j to %j', (input, expected) => {
    expect(trimTrailingSlashes(input)).toBe(expected);
  });

  it('stays linear on a long run of slashes that is not at the end', () => {
    // The input that makes /\/+$/ backtrack quadratically (CodeQL js/polynomial-redos).
    const input = `${'/'.repeat(100_000)}x`;
    const started = performance.now();

    expect(trimTrailingSlashes(input)).toBe(input);
    expect(performance.now() - started).toBeLessThan(100);
  });
});
