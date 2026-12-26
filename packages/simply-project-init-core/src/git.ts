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

import { defaultGitRunner as runGit, type GitRunner } from '@simplysf/simply-core';

export type { GitRunner };

/**
 * The default {@link GitRunner}: `git` on `PATH`, without a shell. It connects over https and ssh only,
 * because the URL it clones comes from the hosting platform's response.
 */
export const defaultGitRunner: GitRunner = (args, options) => runGit(args, { ...options, untrustedUrl: true });

/** Which kind of GitLab token authenticates git over HTTPS, and so which username goes with it. */
/**
 * How git authenticates over HTTPS: a token sent as Basic auth under a platform's username for it.
 * GitLab takes `oauth2` for an access token and `gitlab-ci-token` for a CI job token; GitHub takes
 * `x-access-token`. Each `ProjectHost` builds its own.
 */
export type GitCredential = { username: string; token: string };

/**
 * The environment that makes git send `Authorization: Basic <username:token>` on every HTTPS
 * request, through `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` (git 2.31+). Nothing is
 * written to `.git/config`, so the token does not outlive the command, and it never appears in the
 * remote URL or `git remote -v`.
 */
export function gitAuthEnv(credential: GitCredential): Record<string, string> {
  const basic = Buffer.from(`${credential.username}:${credential.token}`).toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

/** Removes a token, raw or as its Basic-auth form, from text that is about to be shown or thrown. */
export function redactToken(text: string, credential: GitCredential): string {
  const secrets = [credential.token, ...Object.values(gitAuthEnv(credential))].filter((value) => value.length > 8);
  return secrets.reduce((result, secret) => result.split(secret).join('***'), text);
}

async function runAuthenticated(
  git: GitRunner,
  args: string[],
  credential: GitCredential,
  cwd?: string,
): Promise<string> {
  try {
    return await git(args, { cwd, env: gitAuthEnv(credential) });
  } catch (error) {
    // git's stderr does not echo the header, but a custom runner's message might. The original
    // error is deliberately not attached as the cause: its message may still carry the token.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(redactToken(error instanceof Error ? error.message : String(error), credential));
  }
}

export type CloneProjectOptions = {
  /** The project's `http_url_to_repo`. */
  repoUrl: string;
  targetDir: string;
  credential: GitCredential;
  git?: GitRunner;
};

/** Clones the new project, authenticating with the API token without storing it anywhere. */
export async function cloneProject(options: CloneProjectOptions): Promise<void> {
  await runAuthenticated(
    options.git ?? defaultGitRunner,
    ['clone', '--', options.repoUrl, options.targetDir],
    options.credential,
  );
}

export type CommitAndPushOptions = {
  projectDir: string;
  message: string;
  credential: GitCredential;
  git?: GitRunner;
};

export type CommitAndPushResult = {
  /** False when there was nothing to commit, in which case nothing was pushed either. */
  committed: boolean;
  sha?: string;
};

/**
 * Stages everything, commits it with `message`, and pushes the current branch to `origin`. With
 * nothing to commit it does neither, rather than make an empty commit.
 */
export async function commitAndPush(options: CommitAndPushOptions): Promise<CommitAndPushResult> {
  const git = options.git ?? defaultGitRunner;
  const cwd = options.projectDir;
  await git(['add', '--all'], { cwd });
  const status = await git(['status', '--porcelain'], { cwd });
  if (status === '') return { committed: false };

  await git(['commit', '-m', options.message], { cwd });
  const sha = await git(['rev-parse', 'HEAD'], { cwd });
  await runAuthenticated(git, ['push', 'origin', 'HEAD'], options.credential, cwd);
  return { committed: true, sha };
}
