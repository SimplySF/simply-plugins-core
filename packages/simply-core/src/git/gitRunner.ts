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

import { execFile } from 'node:child_process';
import process from 'node:process';

export type GitOptions = {
  cwd?: string;
  /** Added to the process environment. Credentials go here, because arguments show up in process listings. */
  env?: Record<string, string>;
  /**
   * Set this when a URL in `args` came from someone else: git then connects over https and ssh only,
   * so the URL can't name a local path or a transport that runs a command. Left out, git's own
   * `protocol.*` rules apply, so a local or http:// remote the user configured keeps working.
   */
  untrustedUrl?: boolean;
};

/**
 * Runs `git` with `args`, never through a shell, and resolves its stdout: trimmed, unless `trim` is
 * false. Rejects when git fails.
 */
export type GitRunner = (args: string[], options?: GitOptions & { trim?: boolean }) => Promise<string>;

export type GitResult = {
  stdout: string;
  stderr: string;
  /** Both streams in the order git and its hooks printed them. */
  all: string;
  exitCode: number;
};

/** git ran and failed. The message is what git printed, never the command line, which can hold a token. */
export class GitError extends Error {
  public override name = 'GitError';

  public constructor(
    message: string,
    public readonly exitCode?: number,
  ) {
    super(message);
  }
}

const UNTRUSTED_URL_ARGS = [
  '-c',
  'protocol.allow=never',
  '-c',
  'protocol.https.allow=always',
  '-c',
  'protocol.ssh.allow=always',
];

const MAX_BUFFER_MB = 100;

/** The error for a run that produced no exit code. Node's own error isn't attached: it holds the command line. */
function describeFailure(
  subcommand: string,
  error: { code?: unknown; signal?: string | null },
): Error & { code?: string } {
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return new GitError(`git ${subcommand} printed more than ${MAX_BUFFER_MB} MB, so it was stopped.`);
  }
  if (typeof error.code === 'string') {
    // `code` is kept so a caller can tell a missing git or folder from a git failure.
    return Object.assign(new Error(`git failed to start (${error.code}).`), { code: error.code });
  }
  return new GitError(`git ${subcommand} was stopped by ${error.signal ?? 'an unknown signal'}.`);
}

/**
 * Runs `git` on `PATH`, without a shell, and resolves whatever its exit code is. Use it when a
 * non-zero exit is an answer rather than a failure; otherwise use {@link defaultGitRunner}.
 * `GIT_TERMINAL_PROMPT=0` makes a missing credential fail at once instead of waiting on a hidden prompt.
 *
 * @throws If git can't be started, is killed, or prints more than 100 MB.
 */
export function executeGit(args: string[], options?: GitOptions): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    let all = '';
    const child = execFile(
      'git',
      [...(options?.untrustedUrl ? UNTRUSTED_URL_ARGS : []), ...args],
      {
        cwd: options?.cwd,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options?.env },
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_MB * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ stdout, stderr, all, exitCode: 0 });
        } else if (typeof error.code === 'number') {
          resolve({ stdout, stderr, all, exitCode: error.code });
        } else {
          reject(describeFailure(args[0] ?? '', error));
        }
      },
    );
    for (const stream of [child.stdout, child.stderr]) {
      stream?.on('data', (chunk: string) => {
        all += chunk;
      });
    }
  });
}

/**
 * The default {@link GitRunner}, built on {@link executeGit}.
 *
 * @throws {@link GitError} with git's own output when it exits non-zero.
 */
export const defaultGitRunner: GitRunner = async (args, options) => {
  const { stdout, stderr, exitCode } = await executeGit(args, options);
  if (exitCode !== 0) {
    // Some failures are explained on stdout only, such as `git commit` with nothing to commit.
    throw new GitError(stderr.trim() || stdout.trim() || `git ${args[0] ?? ''} failed (exit ${exitCode}).`, exitCode);
  }
  return options?.trim === false ? stdout : stdout.trim();
};
