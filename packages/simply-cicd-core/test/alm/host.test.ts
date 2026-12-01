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
import { toAlmOrigin, trimSlashes } from '../../src/alm/host.js';

describe('trimSlashes', () => {
  it('removes leading and trailing slashes, keeping inner ones', () => {
    expect(trimSlashes('//group/app//')).toBe('group/app');
  });

  it('keeps leading slashes when asked to', () => {
    expect(trimSlashes('/jira/', { leading: false })).toBe('/jira');
  });

  it('handles all-slash and empty input', () => {
    expect(trimSlashes('///')).toBe('');
    expect(trimSlashes('')).toBe('');
  });

  it('stays linear on a long run of slashes followed by other text', () => {
    const value = `${'/'.repeat(100_000)}x`;
    expect(trimSlashes(value, { leading: false })).toBe(value);
  });
});

describe('toAlmOrigin', () => {
  it('adds https:// to a bare host and drops trailing slashes', () => {
    expect(toAlmOrigin('jira.example.com//')).toBe('https://jira.example.com');
  });

  it('keeps a given scheme and context path', () => {
    expect(toAlmOrigin('http://jira.example.com/jira/')).toBe('http://jira.example.com/jira');
  });

  it('returns undefined for blank input', () => {
    expect(toAlmOrigin('  ')).toBeUndefined();
    expect(toAlmOrigin(undefined)).toBeUndefined();
  });
});
