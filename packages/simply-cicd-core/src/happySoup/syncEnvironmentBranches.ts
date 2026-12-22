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

/* eslint-disable no-await-in-loop -- targets sync strictly in their configured order */

import type { VcsMergeability, VcsMergeRequest, VcsProvider } from '../vcs/index.js';
import { getErrorSource } from '../errorSource.js';
import type { HappySoupReleaseVcs } from './createReleaseBranch.js';
import {
  changeRequestLabel,
  DEFAULT_MERGE_WAIT_MINUTES,
  type PollOptions,
  waitForMergeability,
} from './mergeability.js';
import type { BranchSyncRule } from './releaseConfig.js';

// See docs/design/0072-happy-soup-branch-sync.md.

/** Where each target's sync merge request comes from: `branch-sync/environment/uat`. */
export const BRANCH_SYNC_PREFIX = 'branch-sync/';

export type BranchSyncStatus = 'Merged' | 'Up to date' | 'Would sync' | 'Blocked' | 'Failed';

export type BranchSyncTarget = {
  target: string;
  status: BranchSyncStatus;
  /** Commits on the source commit that weren't on the target when the run started. */
  commits: number;
  mergeRequest?: { iid: number; title: string; webUrl?: string };
  mergeCommitSha?: string;
  /** Why it's Blocked or Failed, and what to do. */
  detail?: string;
  /** The tool that reported a `Failed` target's error, when it's known (see `getErrorSource`). */
  errorSource?: string;
};

export type BranchSyncResult = {
  source: string;
  sourceSha: string;
  /** False when no rule has `source` as its source, so nothing ran. */
  configured: boolean;
  targets: BranchSyncTarget[];
};

export type SyncEnvironmentBranchesOptions = PollOptions & {
  vcs: HappySoupReleaseVcs;
  /** `branchSync` from `config/release.json`, sources already defaulted. */
  rules: BranchSyncRule[];
  /** The branch that was pushed. Picks the rule. */
  sourceBranch: string;
  /** The commit to sync. Each sync branch starts here. */
  sourceSha: string;
  /** Linked from each sync merge request's description. */
  pipelineUrl?: string;
  /** Check everything, but create, merge, and delete nothing. */
  dryRun?: boolean;
};

type SyncingProvider = VcsProvider &
  Required<Pick<VcsProvider, 'getMergeability' | 'mergeMergeRequest' | 'deleteBranch'>>;

function assertSyncingProvider(provider: VcsProvider): asserts provider is SyncingProvider {
  const missing = (['getMergeability', 'mergeMergeRequest', 'deleteBranch'] as const).filter(
    (method) => typeof provider[method] !== 'function',
  );
  if (missing.length > 0) {
    throw new Error(`The ${provider.kind} provider does not support syncing branches (missing ${missing.join(', ')}).`);
  }
}

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const summary = (mergeRequest: VcsMergeRequest): BranchSyncTarget['mergeRequest'] => ({
  iid: mergeRequest.iid,
  title: mergeRequest.title,
  webUrl: mergeRequest.webUrl,
});

/** One target's sync, with what every step needs. */
class TargetSync {
  private readonly provider: SyncingProvider;
  private readonly term: string;
  private readonly syncBranch: string;

  public constructor(
    private readonly options: SyncEnvironmentBranchesOptions,
    private readonly target: string,
  ) {
    this.provider = options.vcs.provider as SyncingProvider;
    this.term = this.provider.terminology.changeRequest;
    this.syncBranch = `${BRANCH_SYNC_PREFIX}${target}`;
  }

  private get project(): HappySoupReleaseVcs['project'] {
    return this.options.vcs.project;
  }

  public async run(): Promise<BranchSyncTarget> {
    const { provider, project, target, syncBranch } = this;
    const { sourceSha } = this.options;

    if (!(await provider.branchExists(project, target))) {
      return this.result('Failed', 0, {
        detail: `${target} doesn't exist. Create it, or remove it from branchSync in config/release.json.`,
      });
    }
    const commits = (await provider.compareRefs(project, target, sourceSha)).length;

    // An earlier run's sync that couldn't merge then. Merge it now if it can, before anything new.
    const earlier = await provider.findOpenMergeRequest(project, syncBranch, target);
    if (earlier) {
      if (this.options.dryRun) {
        return this.result('Would sync', commits, {
          mergeRequest: summary(earlier),
          detail: `Would retry the open ${changeRequestLabel(provider, earlier)} first.`,
        });
      }
      const outcome = await this.mergeOrBlock(earlier, commits);
      if (outcome.status !== 'Merged') {
        return outcome;
      }
      // Commits pushed since that sync was opened still need one of their own.
      if ((await provider.compareRefs(project, target, sourceSha)).length === 0) {
        return outcome;
      }
    } else if (commits === 0) {
      return this.result('Up to date', 0);
    } else if (this.options.dryRun) {
      return this.result('Would sync', commits);
    }

    const leftover = await this.clearLeftoverBranch(commits);
    if (leftover) {
      return leftover;
    }

    await provider.createBranch(project, syncBranch, sourceSha);
    const mergeRequest = await provider.createMergeRequest(
      project,
      syncBranch,
      target,
      `Sync ${this.options.sourceBranch} into ${target}`,
      this.description(commits),
      undefined,
      { draft: false, removeSourceBranch: true },
    );
    return this.mergeOrBlock({ ...mergeRequest, headSha: mergeRequest.headSha ?? sourceSha }, commits);
  }

  /**
   * A sync branch with no open merge request is left over: from a merge whose branch wasn't
   * deleted, or a merge request closed by hand. Delete it if everything on it reached the target;
   * otherwise someone may still need it, so leave it and fail.
   */
  private async clearLeftoverBranch(commits: number): Promise<BranchSyncTarget | undefined> {
    const { provider, project, target, syncBranch } = this;
    if (!(await provider.branchExists(project, syncBranch))) {
      return undefined;
    }
    const unmerged = await provider.compareRefs(project, target, syncBranch);
    if (unmerged.length > 0) {
      return this.result('Failed', commits, {
        detail: `${syncBranch} has commits that aren't on ${target}, and no open ${this.term}. Open one from it, or delete the branch.`,
      });
    }
    await provider.deleteBranch(project, syncBranch);
    return undefined;
  }

  /** Waits for the platform, then merges, or reports why the merge request stays open. */
  private async mergeOrBlock(mergeRequest: VcsMergeRequest, commits: number): Promise<BranchSyncTarget> {
    const { provider, project, syncBranch } = this;
    const which = changeRequestLabel(provider, mergeRequest);
    const blocked = (detail: string): BranchSyncTarget =>
      this.result('Blocked', commits, { mergeRequest: summary(mergeRequest), detail });

    const { mergeability, timedOut } = await waitForMergeability(provider, project, mergeRequest, this.options);
    if (timedOut) {
      const minutes = this.options.waitMinutes ?? DEFAULT_MERGE_WAIT_MINUTES;
      return blocked(
        `${which} was still being checked after ${minutes} minute(s) (${provider.kind} reports "${mergeability.detail}"). Merge it once its checks pass, or retry the job.`,
      );
    }
    if (mergeability.state === 'blocked') {
      return blocked(this.blockedDetail(which, mergeability));
    }

    let mergeCommitSha: string | undefined;
    try {
      ({ mergeCommitSha } = await provider.mergeMergeRequest(project, mergeRequest, {
        sha: mergeRequest.headSha,
        // A squash leaves the source's commits out of the target's history, so the next sync
        // would offer the same changes again, and conflict with them.
        squash: false,
        removeSourceBranch: true,
      }));
    } catch (error) {
      return blocked(`${provider.kind} refused to merge ${which}: ${errorMessage(error)}`);
    }

    // GitLab usually deletes it with the merge; GitHub only with its repository setting.
    await provider.deleteBranch(project, syncBranch).catch(() => undefined);
    return this.result('Merged', commits, { mergeRequest: summary(mergeRequest), mergeCommitSha });
  }

  private blockedDetail(which: string, mergeability: Extract<VcsMergeability, { state: 'blocked' }>): string {
    const { target, syncBranch, term } = this;
    const { sourceBranch } = this.options;
    const status = `(${this.provider.kind} reports "${mergeability.detail}")`;
    switch (mergeability.reason) {
      case 'conflict':
        return `${which} conflicts with ${target}, or needs a rebase ${status}. Merge ${target} into ${syncBranch}, resolve the conflicts there, then merge the ${term}. Don't rebase it: that copies ${sourceBranch}'s commits onto ${target} as new ones.`;
      case 'approvals':
        return `${which} needs approvals before it can merge ${status}. This job doesn't approve its own ${term}s; once it's approved, merge it, or retry the job.`;
      case 'checks':
        return `${which} is waiting on required pipelines or status checks ${status}. Merge it once they pass, or retry the job.`;
      case 'discussions':
        return `${which} has unresolved threads ${status}. Resolve them, then merge it, or retry the job.`;
      case 'draft':
        return `${which} was made a draft ${status}. Mark it ready, then merge it, or retry the job.`;
      case 'other':
        return `${which} can't merge ${status}.`;
    }
  }

  private description(commits: number): string {
    const { target, syncBranch, term } = this;
    const { sourceBranch, sourceSha, pipelineUrl } = this.options;
    return [
      `Merges ${sourceBranch} into ${target}, as \`branchSync\` in \`config/release.json\` asks.`,
      '',
      `- Source commit: ${sourceSha}`,
      `- Commits: ${commits}`,
      ...(pipelineUrl ? [`- Pipeline: ${pipelineUrl}`] : []),
      '',
      `Opened by \`sf simply cicd happy-soup sync-branches\`. If it can't merge, merge ${target} into \`${syncBranch}\`, resolve the conflicts there, and merge this ${term}. Don't rebase it.`,
    ].join('\n');
  }

  private result(
    status: BranchSyncStatus,
    commits: number,
    extra: Partial<Omit<BranchSyncTarget, 'target' | 'status' | 'commits'>> = {},
  ): BranchSyncTarget {
    return { target: this.target, status, commits, ...extra };
  }
}

/**
 * Merges the pushed source branch into each target its `branchSync` rule names, through a
 * `branch-sync/<target>` branch and a merge request per target, so the source branch is never
 * written to. A target that can't merge keeps its merge request open, is reported `Blocked`, and
 * the next target still runs; an error on one target makes it `Failed` the same way.
 *
 * Prints nothing; the caller reports the result.
 *
 * @throws {Error} Only if the provider lacks a method it needs, before anything changes.
 */
export async function syncEnvironmentBranches(options: SyncEnvironmentBranchesOptions): Promise<BranchSyncResult> {
  const { sourceBranch, sourceSha } = options;
  assertSyncingProvider(options.vcs.provider);

  const rule = options.rules.find((candidate) => candidate.source === sourceBranch);
  if (!rule) {
    return { source: sourceBranch, sourceSha, configured: false, targets: [] };
  }

  const targets: BranchSyncTarget[] = [];
  for (const target of rule.targets) {
    try {
      targets.push(await new TargetSync(options, target).run());
    } catch (error) {
      const errorSource = getErrorSource(error);
      targets.push({
        target,
        status: 'Failed',
        commits: 0,
        detail: errorMessage(error),
        ...(errorSource ? { errorSource } : {}),
      });
    }
  }
  return { source: sourceBranch, sourceSha, configured: true, targets };
}

/** Whether a sync result should fail the job: some target is Blocked or Failed. */
export function branchSyncFailed(result: BranchSyncResult): boolean {
  return result.targets.some((target) => target.status === 'Blocked' || target.status === 'Failed');
}
