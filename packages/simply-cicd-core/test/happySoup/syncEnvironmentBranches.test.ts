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

import { describe, expect, it, vi } from 'vitest';
import type { VcsCommitLogEntry, VcsMergeability, VcsMergeRequest, VcsProvider } from '../../src/vcs/index.js';
import { setErrorSource } from '../../src/errorSource.js';
import {
  branchSyncFailed,
  syncEnvironmentBranches,
  type SyncEnvironmentBranchesOptions,
} from '../../src/happySoup/syncEnvironmentBranches.js';

const PROD = 'environment/production';
const LDV = 'environment/ldvtest';
const UAT = 'environment/uat';
const SHA = 'a'.repeat(40);

const commits = (count: number): VcsCommitLogEntry[] =>
  Array.from({ length: count }, (_, index) => ({ sha: `c${index}`, message: `commit ${index}`, raw: {} }));

type FakeSetup = {
  /** Branches that exist. Defaults to production and both targets. */
  branches?: string[];
  /** Keyed by `from..to`. Unlisted pairs compare as empty. */
  compare?: Record<string, VcsCommitLogEntry[]>;
  /** Open merge requests, keyed by `source..target`. */
  open?: Record<string, VcsMergeRequest>;
  /** Per merge request iid; the last answer repeats. Defaults to mergeable. */
  mergeability?: Record<number, VcsMergeability[]>;
  mergeError?: Error;
  /** Leave out a method, to check the provider is refused. */
  without?: 'deleteBranch' | 'getMergeability' | 'mergeMergeRequest';
};

function mergeRequest(iid: number, source: string, target: string, headSha = SHA): VcsMergeRequest {
  return {
    id: iid,
    iid,
    title: `Sync ${PROD} into ${target}`,
    sourceBranch: source,
    targetBranch: target,
    webUrl: `https://gitlab.example.com/g/p/-/merge_requests/${iid}`,
    state: 'open',
    draft: false,
    headSha,
    raw: {},
  };
}

/** A provider over in-memory branches and merge requests, every method a spy. */
function fakeProvider(setup: FakeSetup = {}) {
  const branches = new Set(setup.branches ?? [PROD, LDV, UAT]);
  const open = new Map(Object.entries(setup.open ?? {}));
  const compare = { ...setup.compare };
  const answers = new Map(Object.entries(setup.mergeability ?? {}).map(([iid, list]) => [Number(iid), [...list]]));
  let nextIid = 100;

  const spies = {
    branchExists: vi.fn((_project: unknown, name: string) => Promise.resolve(branches.has(name))),
    compareRefs: vi.fn((_project: unknown, from: string, to: string) =>
      Promise.resolve(compare[`${from}..${to}`] ?? []),
    ),
    findOpenMergeRequest: vi.fn((_project: unknown, source: string, target: string) =>
      Promise.resolve(open.get(`${source}..${target}`)),
    ),
    createBranch: vi.fn((_project: unknown, name: string) => {
      branches.add(name);
      return Promise.resolve({ name, raw: {} });
    }),
    createMergeRequest: vi.fn((_project: unknown, source: string, target: string) => {
      const created = mergeRequest(nextIid++, source, target, undefined);
      delete created.headSha;
      open.set(`${source}..${target}`, created);
      return Promise.resolve(created);
    }),
    getMergeability: vi.fn((_project: unknown, current: VcsMergeRequest): Promise<VcsMergeability> => {
      const list = answers.get(current.iid);
      const answer = list && list.length > 1 ? list.shift() : list?.[0];
      return Promise.resolve(answer ?? { state: 'mergeable', detail: 'mergeable' });
    }),
    mergeMergeRequest: vi.fn((_project: unknown, current: VcsMergeRequest) => {
      if (setup.mergeError) return Promise.reject(setup.mergeError);
      open.delete(`${current.sourceBranch}..${current.targetBranch}`);
      // Once merged, the target has everything the source commit had.
      compare[`${current.targetBranch}..${SHA}`] = [];
      return Promise.resolve({ mergeCommitSha: `merge${current.iid}`, raw: {} });
    }),
    deleteBranch: vi.fn((_project: unknown, name: string) => {
      branches.delete(name);
      return Promise.resolve();
    }),
  };
  if (setup.without) {
    delete (spies as Partial<typeof spies>)[setup.without];
  }
  const provider = {
    kind: 'gitlab',
    terminology: { changeRequest: 'merge request', changeRequestShort: 'MR', projectVariable: 'variable' },
    ...spies,
  } as unknown as VcsProvider;
  return { provider, spies, branches };
}

function run(setup: FakeSetup = {}, overrides: Partial<SyncEnvironmentBranchesOptions> = {}) {
  const fake = fakeProvider(setup);
  let clock = 0;
  const result = syncEnvironmentBranches({
    vcs: { provider: fake.provider, project: 'g/p' },
    rules: [{ source: PROD, targets: [LDV, UAT] }],
    sourceBranch: PROD,
    sourceSha: SHA,
    sleep: (ms: number) => {
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
    ...overrides,
  });
  return { result, ...fake };
}

/** Methods that change something on the platform. */
const WRITES = ['createBranch', 'createMergeRequest', 'mergeMergeRequest', 'deleteBranch'] as const;

describe('syncEnvironmentBranches', () => {
  it('does nothing for a pushed branch no rule names', async () => {
    const { result, spies } = run({}, { sourceBranch: 'feature/x' });

    await expect(result).resolves.toEqual({ source: 'feature/x', sourceSha: SHA, configured: false, targets: [] });
    expect(spies.branchExists).not.toHaveBeenCalled();
  });

  it('opens nothing for a target that already has every commit', async () => {
    const { result, spies } = run();

    const synced = await result;

    expect(synced.targets.map((target) => target.status)).toEqual(['Up to date', 'Up to date']);
    expect(branchSyncFailed(synced)).toBe(false);
    for (const write of WRITES) expect(spies[write]).not.toHaveBeenCalled();
  });

  it('syncs through a branch at the pushed commit, merging without squash and deleting the branch', async () => {
    const { result, spies, branches } = run({ compare: { [`${LDV}..${SHA}`]: commits(3) } });

    const synced = await result;

    expect(synced.targets[0]).toEqual({
      target: LDV,
      status: 'Merged',
      commits: 3,
      mergeRequest: {
        iid: 100,
        title: `Sync ${PROD} into ${LDV}`,
        webUrl: 'https://gitlab.example.com/g/p/-/merge_requests/100',
      },
      mergeCommitSha: 'merge100',
    });
    expect(spies.createBranch).toHaveBeenCalledWith('g/p', `branch-sync/${LDV}`, SHA);
    expect(spies.createMergeRequest).toHaveBeenCalledWith(
      'g/p',
      `branch-sync/${LDV}`,
      LDV,
      `Sync ${PROD} into ${LDV}`,
      expect.stringContaining(`Source commit: ${SHA}`),
      undefined,
      { draft: false, removeSourceBranch: true },
    );
    expect(spies.mergeMergeRequest).toHaveBeenCalledWith('g/p', expect.objectContaining({ iid: 100 }), {
      sha: SHA,
      squash: false,
      removeSourceBranch: true,
    });
    expect(branches.has(`branch-sync/${LDV}`)).toBe(false);
  });

  it('leaves a blocked target open, still syncs the next one, and fails the result', async () => {
    const { result, spies } = run({
      compare: { [`${LDV}..${SHA}`]: commits(2), [`${UAT}..${SHA}`]: commits(2) },
      mergeability: { 100: [{ state: 'blocked', reason: 'conflict', detail: 'conflict' }] },
    });

    const synced = await result;

    expect(synced.targets.map((target) => target.status)).toEqual(['Blocked', 'Merged']);
    expect(synced.targets[0].detail).toMatch(/Merge environment\/ldvtest into branch-sync\/environment\/ldvtest/);
    expect(synced.targets[0].detail).toMatch(/Don't rebase it/);
    expect(spies.mergeMergeRequest).toHaveBeenCalledTimes(1);
    expect(branchSyncFailed(synced)).toBe(true);
  });

  it('reports a target whose checks outlast the wait as blocked, with its merge request open', async () => {
    const { result, spies } = run(
      {
        compare: { [`${LDV}..${SHA}`]: commits(1) },
        mergeability: { 100: [{ state: 'checking', detail: 'ci_still_running' }] },
      },
      { rules: [{ source: PROD, targets: [LDV] }], waitMinutes: 1, pollIntervalMs: 20_000 },
    );

    const [target] = (await result).targets;

    expect(target.status).toBe('Blocked');
    expect(target.detail).toMatch(/still being checked after 1 minute\(s\).*ci_still_running/);
    expect(spies.mergeMergeRequest).not.toHaveBeenCalled();
  });

  it("merges an earlier run's open sync, then syncs what was pushed since in the same run", async () => {
    const earlier = mergeRequest(7, `branch-sync/${LDV}`, LDV, 'old0000');
    const { result, spies } = run(
      { open: { [`branch-sync/${LDV}..${LDV}`]: earlier }, compare: { [`${LDV}..${SHA}`]: commits(5) } },
      { rules: [{ source: PROD, targets: [LDV] }] },
    );
    // The earlier sync carried only some of the commits.
    spies.mergeMergeRequest.mockImplementationOnce(() => Promise.resolve({ mergeCommitSha: 'merge7', raw: {} }));

    const [target] = (await result).targets;

    expect(spies.mergeMergeRequest).toHaveBeenNthCalledWith(1, 'g/p', earlier, {
      sha: 'old0000',
      squash: false,
      removeSourceBranch: true,
    });
    expect(spies.createBranch).toHaveBeenCalledWith('g/p', `branch-sync/${LDV}`, SHA);
    expect(target).toMatchObject({ status: 'Merged', mergeCommitSha: 'merge100' });
  });

  it("stops at an earlier run's sync that still can't merge, without opening another", async () => {
    const earlier = mergeRequest(7, `branch-sync/${LDV}`, LDV);
    const { result, spies } = run(
      {
        open: { [`branch-sync/${LDV}..${LDV}`]: earlier },
        compare: { [`${LDV}..${SHA}`]: commits(1) },
        mergeability: { 7: [{ state: 'blocked', reason: 'approvals', detail: 'not_approved' }] },
      },
      { rules: [{ source: PROD, targets: [LDV] }] },
    );

    const [target] = (await result).targets;

    expect(target).toMatchObject({ status: 'Blocked', mergeRequest: { iid: 7 } });
    expect(target.detail).toMatch(/needs approvals/);
    expect(spies.createBranch).not.toHaveBeenCalled();
  });

  it('deletes a leftover sync branch whose commits all reached the target, then syncs', async () => {
    const { result, spies } = run(
      { branches: [PROD, LDV, `branch-sync/${LDV}`], compare: { [`${LDV}..${SHA}`]: commits(1) } },
      { rules: [{ source: PROD, targets: [LDV] }] },
    );

    const [target] = (await result).targets;

    expect(spies.deleteBranch).toHaveBeenNthCalledWith(1, 'g/p', `branch-sync/${LDV}`);
    expect(spies.createBranch).toHaveBeenCalled();
    expect(target.status).toBe('Merged');
  });

  it('leaves alone a leftover sync branch with commits the target lacks, and fails the target', async () => {
    const { result, spies } = run(
      {
        branches: [PROD, LDV, `branch-sync/${LDV}`],
        compare: { [`${LDV}..${SHA}`]: commits(1), [`${LDV}..branch-sync/${LDV}`]: commits(1) },
      },
      { rules: [{ source: PROD, targets: [LDV] }] },
    );

    const [target] = (await result).targets;

    expect(target.status).toBe('Failed');
    expect(target.detail).toMatch(/has commits that aren't on environment\/ldvtest/);
    for (const write of WRITES) expect(spies[write]).not.toHaveBeenCalled();
  });

  it('fails only the target that does not exist', async () => {
    const { result } = run({ branches: [PROD, UAT], compare: { [`${UAT}..${SHA}`]: commits(1) } });

    const synced = await result;

    expect(synced.targets.map((target) => target.status)).toEqual(['Failed', 'Merged']);
    expect(synced.targets[0].detail).toMatch(/environment\/ldvtest doesn't exist/);
  });

  it('turns an error on one target into Failed and goes on', async () => {
    const { result, spies } = run({ compare: { [`${UAT}..${SHA}`]: commits(1) } });
    spies.compareRefs.mockRejectedValueOnce(setErrorSource(new Error('500 Internal Server Error'), 'the GitLab API'));

    const synced = await result;

    expect(synced.targets[0]).toMatchObject({
      target: LDV,
      status: 'Failed',
      detail: '500 Internal Server Error',
      errorSource: 'the GitLab API',
    });
    expect(synced.targets[1].status).toBe('Merged');
  });

  it('reports a refused merge as blocked', async () => {
    const { result } = run(
      { compare: { [`${LDV}..${SHA}`]: commits(1) }, mergeError: new Error('405 Method Not Allowed') },
      { rules: [{ source: PROD, targets: [LDV] }] },
    );

    const [target] = (await result).targets;

    expect(target.status).toBe('Blocked');
    expect(target.detail).toMatch(/refused to merge MR !100.*405/);
  });

  it('changes nothing on a dry run', async () => {
    const earlier = mergeRequest(7, `branch-sync/${UAT}`, UAT);
    const { result, spies } = run(
      {
        open: { [`branch-sync/${UAT}..${UAT}`]: earlier },
        compare: { [`${LDV}..${SHA}`]: commits(2), [`${UAT}..${SHA}`]: commits(1) },
      },
      { dryRun: true },
    );

    const synced = await result;

    expect(synced.targets.map((target) => target.status)).toEqual(['Would sync', 'Would sync']);
    expect(synced.targets[1].detail).toMatch(/retry the open MR !7/);
    for (const write of WRITES) expect(spies[write]).not.toHaveBeenCalled();
    expect(spies.getMergeability).not.toHaveBeenCalled();
  });

  it('refuses a provider that cannot sync, before anything else', async () => {
    const { result, spies } = run({ without: 'deleteBranch' });

    await expect(result).rejects.toThrow(
      'The gitlab provider does not support syncing branches (missing deleteBranch).',
    );
    expect(spies.branchExists).not.toHaveBeenCalled();
  });
});
