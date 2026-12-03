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

import type { VcsMergeability, VcsMergeRequest, VcsProjectRef, VcsProvider } from '../vcs/index.js';

// Shared by `merge-release` (0065) and branch sync (0072). Not exported from the package index.

/** How long `merge-release` and branch sync wait, by default, for the platform to decide. */
export const DEFAULT_MERGE_WAIT_MINUTES = 10;

const DEFAULT_POLL_INTERVAL_MS = 10_000;

/** `MR !12 (url)` on GitLab, `PR #12 (url)` on GitHub. */
export const changeRequestLabel = (
  provider: VcsProvider,
  mergeRequest: Pick<VcsMergeRequest, 'iid' | 'webUrl'>,
): string =>
  `${provider.terminology.changeRequestShort} ${provider.kind === 'github' ? '#' : '!'}${mergeRequest.iid}${mergeRequest.webUrl ? ` (${mergeRequest.webUrl})` : ''}`;

export type PollOptions = {
  /** Defaults to {@link DEFAULT_MERGE_WAIT_MINUTES}. */
  waitMinutes?: number;
  /** Defaults to 10 seconds. */
  pollIntervalMs?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
  /** For tests. */
  now?: () => number;
};

export type MergeabilityWait = {
  /** The last answer: the decided one, or the last `checking` one when the wait ran out. */
  mergeability: VcsMergeability;
  /** True when the platform was still deciding when the wait ran out. */
  timedOut: boolean;
};

/**
 * Polls until the platform has decided whether the merge request can merge, or the wait runs out.
 * Right after a draft is marked ready (`justMarkedReady`), a `draft` answer counts as still
 * deciding, because the platform can report the draft it just cleared.
 */
export async function waitForMergeability(
  provider: Required<Pick<VcsProvider, 'getMergeability'>>,
  project: VcsProjectRef,
  mergeRequest: VcsMergeRequest,
  options: PollOptions & { justMarkedReady?: boolean } = {},
): Promise<MergeabilityWait> {
  const sleep = options.sleep ?? ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const waitMinutes = options.waitMinutes ?? DEFAULT_MERGE_WAIT_MINUTES;
  const interval = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const deadline = now() + waitMinutes * 60_000;

  for (;;) {
    // eslint-disable-next-line no-await-in-loop -- polling is inherently sequential
    const mergeability = await provider.getMergeability(project, mergeRequest);
    const settling =
      mergeability.state === 'checking' ||
      (options.justMarkedReady === true && mergeability.state === 'blocked' && mergeability.reason === 'draft');
    if (!settling) {
      return { mergeability, timedOut: false };
    }
    if (now() + interval > deadline) {
      return { mergeability, timedOut: true };
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(interval);
  }
}
