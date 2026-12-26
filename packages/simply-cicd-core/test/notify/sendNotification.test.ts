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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getErrorSource } from '../../src/errorSource.js';
import { logger } from '../../src/logger.js';
import { sendNotification } from '../../src/notify/sendNotification.js';

vi.mock('../../src/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warn: vi.fn() },
}));

const fetchMock = vi.fn();
const NOTICE = 'This is probably not a problem with Simply CI/CD. The error below was reported by the Teams webhook.';

describe('sendNotification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['a rejected request', () => Promise.resolve({ ok: false, status: 400, statusText: 'Bad Request' })],
    ['a connection that fails', () => Promise.reject(new TypeError('fetch failed'))],
  ])('says %s came from the Teams webhook', async (_, respond) => {
    fetchMock.mockImplementation(respond);

    const error: unknown = await sendNotification('https://teams.example', {}).catch((e: unknown) => e);

    expect(getErrorSource(error)).toBe('the Teams webhook');
    expect(vi.mocked(logger.error).mock.calls[0]).toEqual([NOTICE]);
  });

  it('does not blame Teams for a malformed webhook URL', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to parse URL from nope'));

    const error: unknown = await sendNotification('nope', {}).catch((e: unknown) => e);

    expect(getErrorSource(error)).toBeUndefined();
    expect(logger.error).not.toHaveBeenCalledWith(NOTICE);
  });
});
